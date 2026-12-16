import { mark } from "../api/failureStep";
import type { DashPlan, DashPlayback } from "./dashStream";
import { COPY_CHECK_MS, type StreamEvents as DashEvents } from "./stream";
import { hasForwardRoom } from "./forwardBuffer";
import { PlaybackError, type TransferSample as DashSample } from "./playback";
import { retryDashRead } from "./dashRead";

type VideoTarget = EventTarget &
  Pick<
    HTMLVideoElement,
    | "currentTime"
    | "error"
    | "src"
    | "removeAttribute"
    | "load"
    | "seeking"
    | "autoplay"
    | "play"
  >;
export type Reader = Pick<DashPlayback, "segment" | "clear"> &
  Partial<Pick<DashPlayback, "visible">> & { maxForwardSegments?: number };

function ahead(ranges: TimeRanges, now: number) {
  for (let i = 0; i < ranges.length; i++) {
    if (ranges.start(i) <= now && ranges.end(i) > now)
      return ranges.end(i) - now;
  }
  return 0;
}

function bufferWindow(
  plan: DashPlan,
  media: MediaSource,
  buffer: SourceBuffer,
  maxForwardSegments = 20,
) {
  let next = 0;
  let oldest = 0;
  let reset = true;

  const sizes = new Map<number, number>();
  function hasCapacity(current: number, start: number, now: number) {
    // Reserve a full 32 MiB read within 64 MiB forward, plus one prior
    // keyframe interval. Leave room for the shared policy's 12s threshold.
    let forward = 0;
    for (const [i, size] of sizes) if (i >= current) forward += size;

    return (
      hasForwardRoom(forward) &&
      next - current < maxForwardSegments &&
      start < now + 20
    );
  }
  function advance(now: number) {
    const current = plan.position(now);
    if (reset) {
      reset = false;
      sizes.clear();
      // Include the preceding keyframe for reordered video and overlapping AAC.
      next = oldest = Math.max(0, current - 1);
      if (buffer.buffered.length) {
        buffer.remove(0, Infinity);
        return undefined;
      }
    }
    if (oldest < current - 1 && oldest < next) {
      // End removal inside the old GOP to avoid rounding into the next one.
      sizes.delete(oldest);
      const old = plan.entries[oldest++]!;
      buffer.remove(0, (old.start + old.end) / 2);
      return undefined;
    }
    const entry = plan.entries[next];
    if (!entry) {
      if (media.readyState === "open") media.endOfStream();
      return undefined;
    }

    if (!hasCapacity(current, entry.start, now)) return undefined;
    return entry.index;
  }
  return {
    advance,
    seek() {
      reset = true;
    },
    appended(bytes: number) {
      sizes.set(next++, bytes);
    },
  };
}

type Connection = {
  video: VideoTarget;
  media: MediaSource;
  plan: DashPlan;
  reader: Reader;
  signal: AbortSignal;
  fail: (error: unknown) => void;
  events?: DashEvents;
};

// All SourceBuffer operations are serialized. Seeking invalidates a pending
// read immediately, but any append already in MSE must finish before removal.
function schedule(
  { video, media, plan, reader, signal, fail, events }: Connection,
  buffer: SourceBuffer,
) {
  const range = bufferWindow(plan, media, buffer, reader.maxForwardSegments);
  let generation = 0;
  let appended: DashSample | undefined;
  let pending: AbortController | undefined;

  function seek() {
    generation++;
    appended = undefined;
    events?.onSeek();
    pending?.abort();
    pending = undefined;
    range.seek();
    pump();
  }

  async function append(index: number, request: AbortController) {
    try {
      let sample: DashSample | undefined;
      const abort = AbortSignal.any([signal, request.signal]);
      const bytes = await retryDashRead(abort, () =>
        reader.segment(index, abort, {
          generation,
          onTransfer(value) {
            if (value.generation === generation && value.index === index)
              sample = value;
          },
        }),
      );
      if (request.signal.aborted || signal.aborted) return;
      buffer.appendBuffer(bytes);
      range.appended(bytes.byteLength);
      appended = sample;
    } catch (error) {
      if (!request.signal.aborted) fail(error);
    } finally {
      if (pending === request) pending = undefined;
    }
  }

  function pump() {
    if (signal.aborted || pending || buffer.updating) return;
    try {
      const index = range.advance(video.currentTime);
      if (index === undefined) return;
      pending = new AbortController();
      void append(index, pending);
    } catch (error) {
      fail(new PlaybackError("media", error));
    }
  }
  video.addEventListener("seeking", seek, { signal });
  video.addEventListener("timeupdate", pump, { signal });
  buffer.addEventListener(
    "updateend",
    () => {
      const sample = appended;
      appended = undefined;
      if (sample && !video.seeking)
        events?.onBuffered(sample, ahead(buffer.buffered, video.currentTime));
      pump();
    },
    { signal },
  );
  // Assigning currentTime for a quality change already queued a seek.
  if (!video.seeking) pump();
}

async function openDash(
  connection: Connection,
  start: number,
  decodeError: () => void,
) {
  const { video, media, plan, reader, signal, fail } = connection;
  try {
    const init = await retryDashRead(signal, () =>
      reader.segment(plan.init, signal),
    );
    if (signal.aborted) return;
    const buffer = media.addSourceBuffer(plan.mime);
    buffer.addEventListener("error", decodeError, { signal });
    buffer.addEventListener(
      "updateend",
      () => {
        try {
          media.duration = plan.duration;
          if (start > 0) video.currentTime = Math.min(start, plan.duration);
          schedule(connection, buffer);
        } catch (error) {
          fail(new PlaybackError("media", error));
        }
      },
      { once: true, signal },
    );
    buffer.appendBuffer(init);
  } catch (error) {
    fail(error);
  }
}

export function attachDash(
  video: VideoTarget,
  start: number,
  plan: DashPlan,
  reader: Reader,
  lifetime: AbortSignal,
  onFailure?: (error: PlaybackError) => void,
  events?: DashEvents,
) {
  if (lifetime.aborted) return () => {};
  const controller = new AbortController();
  const { signal } = controller;
  let media: MediaSource;
  let url: string;
  try {
    media = new MediaSource();
    url = URL.createObjectURL(media);
  } catch (error) {
    controller.abort();
    reader.clear();
    onFailure?.(mark(new PlaybackError("media", error), "MEDIA_SOURCE"));
    return () => {};
  }
  let timer: ReturnType<typeof setTimeout> | undefined;

  let detached = false;
  function stop() {
    if (detached) return;
    detached = true;
    lifetime.removeEventListener("abort", stop);
    controller.abort();
    clearTimeout(timer);
    if (video.src === url) {
      video.removeAttribute("src");
      video.load();
    }
    URL.revokeObjectURL(url);
    reader.clear();
  }
  function fail(error: unknown) {
    if (signal.aborted) return;
    const failure =
      error instanceof PlaybackError
        ? error
        : new PlaybackError("media", error);
    // Preserve currentTime and play intent until Video snapshots them during
    // cleanup. Abort outstanding reads immediately even when recovery is possible.
    if (failure.fatal || !onFailure) stop();
    else {
      controller.abort();
      clearTimeout(timer);
    }
    onFailure?.(mark(failure, video.seeking ? "SEEK" : "MEDIA_SOURCE"));
  }
  function decodeError() {
    fail(new PlaybackError("media", video.error));
  }
  async function check() {
    const visible = reader.visible;
    if (!visible) return;
    try {
      if (!(await retryDashRead(signal, () => visible(signal))))
        return fail(new PlaybackError("missing-copy"));
    } catch (error) {
      return fail(error);
    }
    if (!signal.aborted) timer = setTimeout(() => void check(), COPY_CHECK_MS);
  }
  lifetime.addEventListener("abort", stop, { once: true });
  video.addEventListener("error", decodeError, { signal });
  const connection = { video, media, plan, reader, signal, fail, events };
  media.addEventListener(
    "sourceopen",
    () => void openDash(connection, start, decodeError),
    { once: true, signal },
  );
  video.src = url;
  // With autoplay alone, paused stays true until the first frame. Start the
  // play request now so an intervening quality switch can snapshot intent.
  if (video.autoplay) void video.play().catch(() => {});
  void check();
  return stop;
}
