import { PlaybackError } from "./playback";

function delay(signal: AbortSignal, ms: number) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    signal.addEventListener("abort", cancel, { once: true });
  });
}

// Retry verified reads only. No replay of an MSE append or a failed check
// of identity, integrity or authorization.
export async function retryDashRead<T>(
  signal: AbortSignal,
  read: () => Promise<T>,
) {
  const backoff = [250, 750];
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      return await read();
    } catch (error) {
      signal.throwIfAborted();
      const ms = backoff[attempt];
      if (
        !(error instanceof PlaybackError) ||
        error.kind !== "network" ||
        ms === undefined
      )
        throw error;
      await delay(signal, ms);
    }
  }
}
