import { verifiedRanges } from "../transfer/verifiedRanges";
import type { reader } from "../transfer/originalReader";
import { openRemux } from "./mp4";
import { streamFor } from "./dashStream";
import { checked, PlaybackError } from "./playback";

type Original = Pick<Awaited<ReturnType<typeof reader>>, "size" | "read">;

// One verified part per side of a boundary, shared by the audio and video reads.
export function originalRanges(source: Original) {
  return verifiedRanges({
    size: source.size,
    capacity: 2,
    readPart: (index, signal) =>
      checked(signal, undefined, () => source.read(index, signal)),
    error: (reason) =>
      new PlaybackError(reason === "range" ? "limit" : "integrity"),
  });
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
