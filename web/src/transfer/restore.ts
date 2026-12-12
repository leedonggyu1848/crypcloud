/// <reference types="@types/wicg-file-system-access" />
import * as api from "../api/generated/client";
import { keys } from "../vault/keys";
import { send } from "../api/http";
import { manifestSchema, type Item } from "../api/schemas";
import { download, sha } from "../shared/binary";
import { CHUNK } from "./parts";
async function reader(item: Item, signal: AbortSignal) {
  const { version, size, mode } = item;
  const { manifest, digests } = await api.describe(version, { signal });
  const meta = manifestSchema.parse(
    JSON.parse(
      mode === "ENCRYPTED"
        ? await keys().open("manifest/" + version, manifest!)
        : manifest!,
    ),
  );
  if (
    meta.version !== version ||
    meta.size !== size ||
    meta.mode !== mode ||
    digests?.length !== Math.ceil(size / CHUNK)
  )
    throw Error("파일 정보를 확인할 수 없습니다.");
  return {
    mime: meta.mime,
    count: digests.length,
    async read(i: number) {
      const res = await send(api.getPartUrl(version, i), { signal });
      const bytes = await res.arrayBuffer();
      if ((await sha(bytes)) !== digests[i]) throw Error("파일 조각 검증 실패");
      const data =
        mode === "PLAIN"
          ? bytes
          : await keys().part(
              "decrypt",
              version,
              meta.ranges?.findLast((r) => r.first <= i)?.salt ?? meta.salt,
              i,
              bytes,
            );
      if (data.byteLength !== Math.min(CHUNK, size - i * CHUNK))
        throw Error("파일 길이 불일치");
      return data;
    },
  };
}

export async function restore(
  item: Item,
  signal: AbortSignal,
  progress: (n: number) => void,
  preview = false,
) {
  const target = await saveTarget(item, preview);
  const stream = await target?.createWritable();
  const parts: ArrayBuffer[] = [];
  try {
    const source = await reader(item, signal);
    for (let i = 0; i < source.count; i++) {
      const bytes = await source.read(i);
      signal.throwIfAborted();
      if (stream) await stream.write(bytes);
      else parts.push(bytes);
      progress((i + 1) / source.count);
    }
    signal.throwIfAborted();
    if (stream) await stream.close();
    else {
      const blob = new Blob(parts, { type: source.mime });
      if (preview) return blob;
      download(blob, item.name);
    }
  } catch (e) {
    await stream?.abort().catch(() => {});
    throw e;
  }
  return undefined;
}
async function saveTarget(item: Item, preview: boolean) {
  const target =
    !preview && "showSaveFilePicker" in window
      ? await window.showSaveFilePicker({ suggestedName: item.name })
      : null;
  if (!target && item.size > 128 * 1024 * 1024)
    throw Error(
      "128 MiB 초과 파일은 스트리밍 저장을 지원하는 데스크톱 브라우저에서 다운로드하세요.",
    );
  return target;
}
