import { put } from "./parts";

export async function sendPart(
  url: string,
  bytes: ArrayBuffer | Blob,
  signal: AbortSignal,
  digest: string,
) {
  // Fetch can stream the same immutable body on every attempt.
  const body = bytes instanceof Blob ? bytes : new Blob([bytes]);
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      await put(url, body, "application/octet-stream", signal, digest);
      break;
    } catch (e) {
      if (signal.aborted || attempt === 2 || !(e instanceof TypeError)) throw e;
    }
  }
}
