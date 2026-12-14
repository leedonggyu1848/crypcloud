import { CHUNK } from "../transfer/parts";
import type { reader } from "../transfer/originalReader";
import { openRemux } from "./mp4";
import { streamFor } from "./dashStream";
import { checked, PlaybackError } from "./playback";

type Original = Pick<Awaited<ReturnType<typeof reader>>, "size" | "read">;

function checkRange(first: number, last: number, size: number) {
  if (
    !Number.isSafeInteger(first) ||
    !Number.isSafeInteger(last) ||
    first < 0 ||
    last <= first ||
    last > size ||
    last - first > 32 * 1024 * 1024
  )
    throw new PlaybackError("limit");
}

// One verified part per side of a boundary, shared by the audio and video reads.
export function originalRanges(source: Original) {
  const cache = new Map<number, ArrayBuffer>();
  return {
    size: source.size,
    clear: () => cache.clear(),
    async read(first: number, last: number, signal: AbortSignal) {
      signal.throwIfAborted();
      checkRange(first, last, source.size);
      const result = new Uint8Array(last - first);
      for (let cursor = first; cursor < last;) {
        const index = Math.floor(cursor / CHUNK);
        let part = cache.get(index);
        if (!part) {
          part = await checked(signal, undefined, () =>
            source.read(index, signal),
          );
          if (cache.size >= 2) cache.delete(cache.keys().next().value!);
        } else cache.delete(index);
        cache.set(index, part);
        const offset = cursor % CHUNK;
        const length = Math.min(last - cursor, part.byteLength - offset);
        if (length <= 0) throw new PlaybackError("integrity");
        result.set(new Uint8Array(part, offset, length), cursor - first);
        cursor += length;
      }
      return result.buffer;
    },
  };
}

export async function originalStream(source: Original, signal: AbortSignal) {
  const file = originalRanges(source);
  let movie;
  try {
    movie = await openRemux(file, signal);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof PlaybackError) throw error.cause ?? error;
    // Unsupported containers and codecs can still use native range playback.
    return undefined;
  }
  const mime = `video/mp4; codecs="${movie.codecs}"`;
  if (!MediaSource.isTypeSupported(mime)) return undefined;
  let duration = 0;
  const entries = movie.durations.map((seconds, i) => {
    const start = duration;
    duration += seconds;
    return { start, end: duration, index: i + 1 };
  });
  return streamFor(
    {
      clear: file.clear,
      maxForwardSegments: 2,
      async segment(index, request) {
        return index === 0 ? movie.init : movie.next(index - 1, request);
      },
    },
    {
      mime,
      duration,
      entries,
      init: 0,
      position(seconds) {
        const i = entries.findIndex((entry) => seconds < entry.end);
        return i < 0 ? entries.length - 1 : i;
      },
    },
    signal,
  );
}
