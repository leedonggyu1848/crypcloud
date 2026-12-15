import { during, mark } from "../api/failureStep";
import * as api from "../api/generated/client";

import { openManifest } from "../vault/original";
import type { Item } from "../api/schemas";

import { CHUNK, readPart } from "./parts";
import { verifiedRanges } from "./verifiedRanges";

export async function reader(item: Item, signal: AbortSignal) {
  const { version, mode } = item;
  const size = item.storedSize ?? item.size;
  const { manifest, digests } = await during("DOWNLOAD", () =>
    api.describe(version, { signal }),
  );
  const meta = await during("MANIFEST", () => openManifest(item, manifest!));
  if (digests?.length !== Math.ceil(size / CHUNK))
    throw mark(Error("파일 정보를 확인할 수 없습니다."), "MANIFEST");
  return {
    mime: meta.mime,
    size: meta.size,
    count: digests.length,
    async read(i: number, request = signal) {
      const salt =
        meta.ranges?.findLast((range) => range.first <= i)?.salt ?? meta.salt;
      const data = await readPart({ version, mode, salt, digests }, i, request);
      if (data.byteLength !== Math.min(CHUNK, size - i * CHUNK))
        throw mark(Error("파일 길이 불일치"), "VERIFY_PART");
      const end = Math.min(data.byteLength, meta.size - i * CHUNK);
      if (end === data.byteLength) return data;
      if (end < 0 || new Uint8Array(data, end).some(Boolean))
        throw mark(Error("잘못된 파일 패딩"), "PADDING");
      return data.slice(0, end);
    },
  };
}

export async function originalBytes(item: Item, signal: AbortSignal) {
  return rangeReader(await reader(item, signal), signal);
}
export function rangeReader(
  source: Awaited<ReturnType<typeof reader>>,
  signal: AbortSignal,
) {
  const ranges = verifiedRanges({
    size: source.size,
    capacity: 8,
    readPart: (index, request) => source.read(index, request),
    error: (reason) =>
      Error(reason === "range" ? "잘못된 영상 범위" : "파일 길이 불일치"),
  });
  signal.addEventListener("abort", ranges.clear, { once: true });
  return {
    size: source.size,
    mime: source.mime,
    read(start: number, end: number, request = signal) {
      const abort =
        request === signal ? signal : AbortSignal.any([signal, request]);
      return ranges.read(start, end, abort);
    },
  };
}
