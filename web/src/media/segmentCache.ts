export const MAX_CACHE_BYTES = 32 * 1024 * 1024;
export function segmentCache(signal: AbortSignal) {
  const cached = new Map<number, Blob>();
  let retained = 0;
  function clear() {
    cached.clear();
    retained = 0;
  }
  signal.addEventListener("abort", clear, { once: true });
  function retain(index: number, data: ArrayBuffer) {
    if (cached.has(index)) return;
    while (retained + data.byteLength > MAX_CACHE_BYTES) {
      const oldest = cached.keys().next().value;
      if (oldest === undefined) return;
      retained -= cached.get(oldest)!.size;
      cached.delete(oldest);
    }
    cached.set(index, new Blob([data]));
    retained += data.byteLength;
  }
  return {
    get: (index: number) => cached.get(index),
    retain,
    clear,
    get bytes() {
      return retained;
    },
  };
}
