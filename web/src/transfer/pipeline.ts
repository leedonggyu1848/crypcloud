// Only one prepared part may wait behind the current write. Publish in order.
export async function pipeline<T>(
  first: number,
  count: number,
  signal: AbortSignal,
  prepare: (i: number) => Promise<T>,
  write: (i: number, value: T) => Promise<void>,
) {
  if (first >= count) return;
  let pending = prepare(first);
  for (let i = first; i < count; i++) {
    const value = await pending;
    signal.throwIfAborted();
    if (i + 1 < count) {
      pending = prepare(i + 1);
      // The current write may fail before we await the next read.
      void pending.catch(() => {});
    }
    await write(i, value);
  }
}
