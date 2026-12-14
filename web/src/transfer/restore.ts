/// <reference types="@types/wicg-file-system-access" />
import { pipeline } from "./pipeline";
import * as api from "../api/generated/client";

import { binaryMime, openManifest } from "../vault/original";
import type { Item } from "../api/schemas";
import { download } from "../shared/binary";
import { CHUNK, readPart } from "./parts";
export async function reader(item: Item, signal: AbortSignal) {
  const { version, mode } = item;
  const size = item.storedSize ?? item.size;
  const { manifest, digests } = await api.describe(version, { signal });
  const meta = await openManifest(item, manifest!);
  if (digests?.length !== Math.ceil(size / CHUNK))
    throw Error("파일 정보를 확인할 수 없습니다.");
  return {
    mime: meta.mime,
    size: meta.size,
    count: digests.length,
    async read(i: number, request = signal) {
      const salt =
        meta.ranges?.findLast((range) => range.first <= i)?.salt ?? meta.salt;
      const data = await readPart({ version, mode, salt, digests }, i, request);
      if (data.byteLength !== Math.min(CHUNK, size - i * CHUNK))
        throw Error("파일 길이 불일치");
      const end = Math.min(data.byteLength, meta.size - i * CHUNK);
      if (end === data.byteLength) return data;
      if (end < 0 || new Uint8Array(data, end).some(Boolean))
        throw Error("잘못된 파일 패딩");
      return data.slice(0, end);
    },
  };
}

export const TEXT_LIMIT = 100000;
export const BLOB_LIMIT = 128 * 1024 * 1024;
export const largeFileHelp =
  "128 MiB 초과 원본은 스트리밍 저장이 가능한 데스크톱 브라우저에서 파일 정보의 다운로드 버튼으로 저장하세요.";
export function canStreamSave() {
  return typeof window.showSaveFilePicker === "function";
}
export function textPreview(bytes: ArrayBuffer, mime: string) {
  const text = new TextDecoder().decode(bytes.slice(0, TEXT_LIMIT), {
    stream: bytes.byteLength > TEXT_LIMIT,
  });
  return new Blob([text], { type: mime });
}

export async function restore(
  item: Item,
  signal: AbortSignal,
  progress: (n: number) => void,
  preview = false,
  prepared?: Awaited<ReturnType<typeof reader>>,
) {
  if (preview) {
    const source = prepared ?? (await reader(item, signal));
    const mime = source.mime.toLowerCase();
    if (mime.startsWith("text/") || mime === "application/json") {
      const bytes = source.count ? await source.read(0) : new ArrayBuffer(0);
      return textPreview(bytes, mime);
    }
    if (
      !/^image\/(png|webp|jpeg|avif|gif)$/.test(mime) &&
      !mime.startsWith("video/")
    )
      throw Error("지원되지 않는 형식입니다. 원본 다운로드를 이용하세요.");
    return collect(item, signal, progress, true, source);
  }
  return collect(item, signal, progress, false);
}
async function collect(
  item: Item,
  signal: AbortSignal,
  progress: (n: number) => void,
  preview: boolean,
  prepared?: Awaited<ReturnType<typeof reader>>,
) {
  const target = await saveTarget(item, preview);
  const stream = await target?.createWritable();
  const parts: ArrayBuffer[] = [];
  try {
    const source = prepared ?? (await reader(item, signal));
    await pipeline(
      0,
      source.count,
      signal,
      (i) => source.read(i),
      async (i, bytes) => {
        signal.throwIfAborted();
        if (stream) await stream.write(bytes);
        else parts.push(bytes);
        progress((i + 1) / source.count);
      },
    );
    signal.throwIfAborted();
    if (stream) await stream.close();
    else {
      const blob = new Blob(parts, { type: source.mime });
      if (preview) return blob;
      // Chrome can append a MIME-derived extension to an extensionless name.
      download(
        item.sealedInfo && !item.name.includes(".")
          ? blob.slice(0, blob.size, binaryMime)
          : blob,
        item.name,
      );
    }
  } catch (e) {
    await stream?.abort().catch(() => {});
    throw e;
  }
  return undefined;
}
async function saveTarget(item: Item, preview: boolean) {
  const target =
    !preview && canStreamSave()
      ? await window.showSaveFilePicker({ suggestedName: item.name })
      : null;
  if (!target && item.size > BLOB_LIMIT)
    throw Error(
      preview
        ? "메모리 미리보기는 128 MiB까지 가능합니다. " + largeFileHelp
        : largeFileHelp,
    );
  return target;
}
