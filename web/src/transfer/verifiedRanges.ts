import { CHUNK } from "./parts";
import { MAX_ORIGINAL_RANGE_BYTES } from "./rangeLimit";

type RangeOptions = {
  size: number;
  capacity: number;
  readPart: (index: number, signal: AbortSignal) => Promise<ArrayBuffer>;
  error: (reason: "range" | "length") => Error;
};

function validRange(start: number, end: number, size: number) {
  return (
    Number.isSafeInteger(start) &&
    Number.isSafeInteger(end) &&
    start >= 0 &&
    start < end &&
    end <= size &&
    end - start <= MAX_ORIGINAL_RANGE_BYTES
  );
}

export function verifiedRanges({
  size,
  capacity,
  readPart,
  error,
}: RangeOptions) {
  const cache = new Map<number, ArrayBuffer>();
  return {
    size,
    clear: () => cache.clear(),
    async read(start: number, end: number, signal: AbortSignal) {
      signal.throwIfAborted();
      if (!validRange(start, end, size)) throw error("range");
      // Workers can take ownership of the result without detaching cached parts.
      const result = new Uint8Array(end - start);
      for (let pos = start; pos < end;) {
        const index = Math.floor(pos / CHUNK);
        const part = cache.get(index) ?? (await readPart(index, signal));
        signal.throwIfAborted();
        if (part.byteLength !== Math.min(CHUNK, size - index * CHUNK))
          throw error("length");
        cache.delete(index);
        cache.set(index, part);
        if (cache.size > capacity) cache.delete(cache.keys().next().value!);

        const offset = pos % CHUNK;
        const length = Math.min(part.byteLength - offset, end - pos);
        result.set(new Uint8Array(part, offset, length), pos - start);
        pos += length;
      }
      return result.buffer;
    },
  };
}
