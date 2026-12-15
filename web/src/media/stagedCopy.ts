import type { Quality } from "./renditions";
import { openFragmentStore } from "./fragmentStore";
import type { Save } from "./transcode";

// Queue only ordinals. Keeping a promise closure over each plaintext buffer
// would retain an entire movie while the original is in flight.
export function stagedCopy(
  height: Quality | undefined,
  signal: AbortSignal,
  fail: (error: unknown) => void,
  stage?: (count: number) => void,
) {
  let store: Awaited<ReturnType<typeof openFragmentStore>>;
  let pending = Promise.resolve(),
    queued = 0;
  let direct = false;

  async function drain() {
    try {
      await pending;
    } finally {
      await store?.close();
      store = undefined;
    }
  }

  function enqueue(index: number, writer: Promise<{ save: Save }>) {
    queued++;
    stage?.(queued);
    pending = pending.then(async () => {
      const target = await writer;
      signal.throwIfAborted();
      const data = await store!.take(index);
      await target.save(data, index);
      queued--;
      stage?.(queued);
      return undefined;
    });
    void pending.catch(fail);
  }

  async function save(
    writer: Promise<{ save: Save }>,
    data: ArrayBuffer,
    index: number,
    waiting: boolean,
  ) {
    if (index === 0 && waiting && height !== undefined)
      store = await openFragmentStore(height, signal).catch(() => undefined);
    if (store && (waiting || queued > 0)) {
      const staged = await store.put(data, index).catch(() => false);
      if (staged) {
        enqueue(index, writer);
        return;
      }
    }
    // On quota denial or at the cap, preserve ordering and switch to the
    // normal bounded writer. Never skip an already stored segment.
    if (!direct) {
      direct = true;
      await drain();
    }
    signal.throwIfAborted();
    await (await writer).save(data, index);
  }
  return { save, drain };
}
