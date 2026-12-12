/// <reference types="@types/wicg-file-system-access" />
import { wrap } from "comlink";
import type { KeyWorker } from "./crypto.worker";
import * as api from "./generated/client";
import { recover, withCheckpoint, type RangeKey } from "./resume";
import { send } from "./http";
import { manifestSchema, type Item, type Library } from "./schemas";
export type { Item, Library, Folder } from "./schemas";

let instance: Worker | undefined;
let remote: ReturnType<typeof wrap<KeyWorker>> | undefined;
export function keys() {
  if (!remote) {
    instance = new Worker(new URL("./crypto.worker.ts", import.meta.url), {
      type: "module",
    });
    remote = wrap<KeyWorker>(instance);
  }
  return remote;
}
export function lock() {
  instance?.terminate();
  instance = undefined;
  remote = undefined;
}
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export async function keyFile(id: string, password: string) {
  const text = await keys().generate(id, password);
  download(new Blob([text]), "crypcloud-" + id + ".key");
  return sha(new TextEncoder().encode(text).buffer);
}
export async function unlock(
  data: Library,
  file: File,
  created: string,
  password: string,
) {
  if (file.size > 2048) throw Error("올바른 키 파일을 선택하세요.");
  const text = await sha(await file.arrayBuffer());
  if (!data.keyCheck && (!created || text !== created))
    throw Error("방금 저장한 키 파일을 다시 선택하세요.");
  const value = await keys().unlock(
    file,
    data.vaultId,
    data.keyCheck ?? undefined,
    password,
  );
  if (!data.keyCheck)
    try {
      await api.register({ value });
    } catch (e) {
      lock();
      throw e;
    }
}
const CHUNK = 4194304;
export async function sha(bytes: ArrayBuffer) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
}
export async function put(
  url: string,
  data: ArrayBuffer,
  type: string,
  signal: AbortSignal,
) {
  await send(url, {
    method: "PUT",
    headers: { "Content-Type": type, "X-SHA256": await sha(data) },
    body: data,
    signal,
  });
}
export async function upload(
  file: File,
  folderId: string | undefined,
  secure: boolean,
  signal: AbortSignal,
  progress: (n: number) => void,
  vaultId: string,
  replace?: Item,
) {
  return withCheckpoint(
    file,
    [vaultId, folderId, secure, replace?.id, replace?.revision],
    signal,
    CHUNK,
    sha,
    (key) => sendFile(file, folderId, secure, signal, progress, replace, key),
  );
}
async function cancelFailed(
  version: string,
  checkpoint: string | undefined,
  signal: AbortSignal,
  e: unknown,
) {
  if (!checkpoint || signal.aborted || e instanceof DOMException) {
    if (checkpoint) localStorage.removeItem(checkpoint);
    await api.cancel(version).catch(() => {});
  }
}
function plan(
  previous: Awaited<ReturnType<typeof recover>>,
  version: string,
  checkpoint?: string,
) {
  const first = previous?.completed ?? 0;
  const salt = btoa(
    String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))),
  );
  // Never re-encrypt a possibly attempted index with its former key.
  const ranges = previous?.keys.filter((r) => r.first < first) ?? [];
  ranges.push({ first, salt });
  const persist = () => {
    if (checkpoint)
      localStorage.setItem(
        checkpoint,
        JSON.stringify({ version, keys: ranges, time: Date.now() }),
      );
  };
  return { salt, first, ranges, persist };
}
async function sendFile(
  file: File,
  folderId: string | undefined,
  secure: boolean,
  signal: AbortSignal,
  progress: (n: number) => void,
  replace?: Item,
  checkpoint?: string,
) {
  const mode = secure ? "ENCRYPTED" : "PLAIN";
  const mime = file.type || "application/octet-stream";
  const previous = checkpoint ? await recover(checkpoint, signal) : undefined;
  if (previous?.published) {
    localStorage.removeItem(checkpoint!);
    return previous.version;
  }
  const version =
    previous?.version ??
    (await beginUpload(
      file,
      { folderId, mode, mime, size: file.size },
      signal,
      replace,
    ));
  const count = Math.ceil(file.size / CHUNK);
  const { salt, first, ranges, persist } = plan(previous, version, checkpoint);
  try {
    persist();
    await sendParts({
      first,
      count,
      file,
      secure,
      salt,
      version,
      signal,
      progress,
      persist,
    });
    const text = JSON.stringify({
      version,
      mode,
      mime,
      size: file.size,
      salt,
      ranges,
    });
    const manifest = secure
      ? await keys().seal("manifest/" + version, text)
      : text;
    await api.commit(version, { manifest }, { signal });
  } catch (e) {
    await cancelFailed(version, checkpoint, signal, e);
    throw e;
  }
  if (checkpoint) localStorage.removeItem(checkpoint);
  return version;
}

export async function reader(item: Item, signal: AbortSignal) {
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
              meta.ranges?.findLast((r: RangeKey) => r.first <= i)?.salt ??
                meta.salt,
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
async function sendPart(url: string, bytes: ArrayBuffer, signal: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    try {
      await put(url, bytes, "application/octet-stream", signal);
      break;
    } catch (e) {
      if (signal.aborted || attempt === 2 || !(e instanceof TypeError)) throw e;
    }
  }
}
async function beginUpload(
  file: File,
  options: Omit<api.Begin, "name">,
  signal: AbortSignal,
  replace?: Item,
) {
  const name =
    options.mode === "ENCRYPTED"
      ? await keys().seal("name", file.name)
      : file.name;
  const { id } = await api.begin(
    { ...options, name, replace: replace?.id, revision: replace?.revision },
    { signal },
  );
  if (!id) throw Error("업로드 ID 없음");
  return id;
}
async function sendParts({
  first,
  count,
  file,
  secure,
  salt,
  version,
  signal,
  progress,
  persist,
}: {
  first: number;
  count: number;
  file: File;
  secure: boolean;
  salt: string;
  version: string;
  signal: AbortSignal;
  progress: (n: number) => void;
  persist: () => void;
}) {
  for (let i = first; i < count; i++) {
    signal.throwIfAborted();
    const raw = await file.slice(i * CHUNK, (i + 1) * CHUNK).arrayBuffer();
    const bytes = secure
      ? await keys().part("encrypt", version, salt, i, raw)
      : raw;
    await sendPart(api.getUploadUrl(version, i), bytes, signal);
    if (i % 32 === 0) persist();
    progress((i + 1) / count);
  }
}
