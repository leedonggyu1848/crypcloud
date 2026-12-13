import type { DashPlan, DashPlayback } from "./dashStream";
import type { StreamEvents as DashEvents } from "./Video";
import {
  MAX_PART_BYTES,
  PlaybackError,
  type TransferSample as DashSample,
} from "./playback";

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
type Reader = Pick<DashPlayback, "segment" | "visible" | "clear">;

function ahead(ranges: TimeRanges, now: number) {
  for (let i = 0; i < ranges.length; i++) {
    if (ranges.start(i) <= now && ranges.end(i) > now)
      return ranges.end(i) - now;
  }
  return 0;
}

// All SourceBuffer operations are serialized. Seeking invalidates a pending
// read immediately, but any append already in MSE must finish before removal.
function schedule(
  video: VideoTarget,
  media: MediaSource,
  buffer: SourceBuffer,
  plan: DashPlan,
  reader: Reader,
  signal: AbortSignal,
  fail: (error: unknown) => void,
  events?: DashEvents,
) {
  let next = 0;
  let oldest = 0;
  let reset = true;
  let generation = 0;
  let appended: DashSample | undefined;
  let pending: AbortController | undefined;
  const sizes = new Map<number, number>();

  function seek() {
    generation++;
    appended = undefined;
    events?.onSeek();
    pending?.abort();
    pending = undefined;
    reset = true;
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
      sizes.set(next, bytes.byteLength);
      appended = sample;
      next++;
    } catch (error) {
      if (!request.signal.aborted) fail(error);
    } finally {
      if (pending === request) pending = undefined;
    }
  }

  function advance() {
    const now = video.currentTime;
    const current = plan.position(now);
    if (reset) {
      reset = false;
      sizes.clear();
      // Include the preceding keyframe for reordered video and overlapping AAC.
      next = oldest = Math.max(0, current - 1);
      if (buffer.buffered.length) {
        buffer.remove(0, Infinity);
        return;
      }
    }
    if (oldest < current - 1 && oldest < next) {
      // End removal inside the old GOP to avoid rounding into the next one.
      sizes.delete(oldest);
      const old = plan.entries[oldest++]!;
      buffer.remove(0, (old.start + old.end) / 2);
      return;
    }
    const entry = plan.entries[next];
    if (!entry) {
      if (media.readyState === "open") media.endOfStream();
      return;
    }
    // Reserve a full 32 MiB read within 64 MiB forward, plus one prior
    // keyframe interval. Leave room for the shared policy's 12s threshold.
    let forward = 0;
    for (const [i, size] of sizes) if (i >= current) forward += size;
    if (
      forward + MAX_PART_BYTES > 64 * 1024 * 1024 ||
      next - current >= 20 ||
      entry.start >= now + 20
    )
      return;
    pending = new AbortController();
    void append(entry.index, pending);
  }

  function pump() {
    if (signal.aborted || pending || buffer.updating) return;
    try {
      advance();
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
  const media = new MediaSource();
  const url = URL.createObjectURL(media);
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
    onFailure?.(failure);
  }
  function decodeError() {
    fail(new PlaybackError("media", video.error));
  }
  async function check() {
    try {
      if (!(await retryDashRead(signal, () => reader.visible(signal))))
        return fail(new PlaybackError("missing-copy"));
    } catch (error) {
      return fail(error);
    }
    if (!signal.aborted) timer = setTimeout(() => void check(), 4000);
  }
  async function open() {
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
            schedule(video, media, buffer, plan, reader, signal, fail, events);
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
  lifetime.addEventListener("abort", stop, { once: true });
  video.addEventListener("error", decodeError, { signal });
  media.addEventListener("sourceopen", () => void open(), {
    once: true,
    signal,
  });
  video.src = url;
  // With autoplay alone, paused stays true until the first frame. Start the
  // play request now so an intervening quality switch can snapshot intent.
  if (video.autoplay) void video.play().catch(() => {});
  void check();
  return stop;
}
