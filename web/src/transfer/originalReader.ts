import * as api from "../api/generated/client";

import { openManifest } from "../vault/original";
import type { Item } from "../api/schemas";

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

// Cache only verified plaintext in the owning tab. Never transfer a cache
// entry directly: a transferred ArrayBuffer becomes detached.
export async function originalBytes(item: Item, signal: AbortSignal) {
  return rangeReader(await reader(item, signal), signal);
}
export function rangeReader(
  source: Awaited<ReturnType<typeof reader>>,
  signal: AbortSignal,
) {
  const cache = new Map<number, ArrayBuffer>();
  signal.addEventListener("abort", () => cache.clear(), { once: true });
  async function part(index: number, request: AbortSignal) {
    signal.throwIfAborted();
    request.throwIfAborted();
    const bytes = cache.get(index) ?? (await source.read(index, request));
    signal.throwIfAborted();
    request.throwIfAborted();
    cache.delete(index);
    cache.set(index, bytes);
    if (cache.size > 8) cache.delete(cache.keys().next().value!);
    return bytes;
  }
  return {
    size: source.size,
    mime: source.mime,
    async read(start: number, end: number, request = signal) {
      if (
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start < 0 ||
        end > source.size ||
        start >= end ||
        end - start > 32 * 1024 * 1024
      )
        throw Error("잘못된 영상 범위");
      const out = new Uint8Array(end - start);
      for (let pos = start; pos < end;) {
        const bytes = await part(Math.floor(pos / CHUNK), request);
        const offset = pos % CHUNK;
        const length = Math.min(bytes.byteLength - offset, end - pos);
        if (length <= 0) throw Error("파일 길이 불일치");
        out.set(new Uint8Array(bytes, offset, length), pos - start);
        pos += length;
      }
      return out.buffer;
    },
  };
}
