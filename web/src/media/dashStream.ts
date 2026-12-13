import { buildDash } from "./dash";
import { attachDash, DashError } from "./dashBuffer";
import type { Stream, StreamEvents as DashEvents } from "./Video";
import { MAX_PART_BYTES, PlaybackError, type Playback } from "./playback";

type Observation = Parameters<Playback["segment"]>[2];

// Only pass copies opened by loadRendition for the same item.
export type DashPlayback = Pick<
  Playback,
  "duration" | "timeline" | "segment" | "visible" | "clear"
> & {
  copy: Pick<Playback["copy"], "id" | "size">;
};

async function read(
  playback: DashPlayback,
  index: number,
  signal: AbortSignal,
  options?: Observation,
) {
  signal.throwIfAborted();
  const bytes = await playback.segment(index, signal, options);
  signal.throwIfAborted();
  if (!bytes.byteLength) throw new DashError("integrity");
  if (bytes.byteLength > MAX_PART_BYTES) throw new DashError("limit");
  return bytes;
}

async function describe(playback: DashPlayback, signal: AbortSignal) {
  const { createFile, MP4BoxBuffer } = await import("mp4box");
  const init = await read(playback, 0, signal);
  try {
    const movie = createFile(false);
    movie.appendBuffer(MP4BoxBuffer.fromArrayBuffer(init, 0));
    const { videoTracks, audioTracks } = movie.getInfo();
    if (videoTracks.length !== 1 || audioTracks.length > 1)
      throw new DashError("integrity");
    const codecs = [...videoTracks, ...audioTracks]
      .map((track) => track.codec)
      .join(",");
    let end = 0;
    const durations = playback.timeline.map(({ index, start, duration }, i) => {
      if (index !== i + 1 || start !== end) throw new DashError("integrity");
      end += duration;
      return duration;
    });
    if (end !== playback.duration || !Number.isSafeInteger(playback.copy.size))
      throw new DashError("integrity");
    return {
      id: playback.copy.id,
      durations,
      codecs,
      bandwidth: Math.ceil((playback.copy.size * 8) / end),
    };
  } catch (error) {
    throw new DashError("integrity", error);
  }
}

// Parse only the MPD just built here. No network manifest or arbitrary URL input.
function select({ mpd, resolve }: ReturnType<typeof buildDash>, id: string) {
  const doc = new DOMParser().parseFromString(mpd, "application/xml");
  const template = doc.querySelector("SegmentTemplate")!;
  const scale = Number(template.getAttribute("timescale"));
  const first = Number(template.getAttribute("startNumber"));
  const init = template.getAttribute("initialization")!;
  const media = template.getAttribute("media")!;
  const representation = Array.from(
    doc.querySelectorAll("Representation"),
  ).find(
    (rep) => resolve(init.replace("$RepresentationID$", rep.id)).id === id,
  );
  if (!representation) throw new DashError("integrity");
  function part(pattern: string, number: number) {
    const ref = resolve(
      pattern
        .replace("$RepresentationID$", representation!.id)
        .replace("$Number$", String(number)),
    );
    if (ref.id !== id || ref.index !== number) throw new DashError("integrity");
    return ref.index;
  }
  const entries = Array.from(
    template.querySelectorAll("SegmentTimeline > S"),
    (s, i) => {
      const t = Number(s.getAttribute("t"));
      const d = Number(s.getAttribute("d"));
      return {
        index: part(media, i + first),
        start: t / scale,
        end: (t + d) / scale,
      };
    },
  );
  const mime = representation.parentElement!.getAttribute("mimeType");
  return {
    mime: `${mime}; codecs="${representation.getAttribute("codecs")}"`,
    init: part(init, 0),
    entries,
    duration: entries.at(-1)!.end,
    position(seconds: number) {
      const i = entries.findIndex((entry) => seconds < entry.end);
      return i < 0 ? entries.length - 1 : i;
    },
  };
}

export type DashPlan = ReturnType<typeof select>;

// undefined permits the caller to use HLS. Authentication and validation
// failures reject instead. The caller owns the rendition lifetime signal.
export async function dashStream(
  copies: readonly DashPlayback[],
  selectedId: string,
  signal: AbortSignal,
  events?: DashEvents,
) {
  signal.throwIfAborted();
  if (typeof MediaSource === "undefined" || !MediaSource.isTypeSupported)
    return undefined;
  const playback = copies.find((p) => p.copy.id === selectedId);
  if (!playback || copies.length > 4) throw new DashError("integrity");
  const rows = [];
  for (const copy of copies) rows.push(await describe(copy, signal));
  signal.throwIfAborted();
  let plan: DashPlan;
  try {
    plan = select(buildDash(rows), selectedId);
  } catch (error) {
    throw new DashError("integrity", error);
  }
  if (!MediaSource.isTypeSupported(plan.mime)) return undefined;
  const segment = (index: number, abort: AbortSignal, options?: Observation) =>
    read(playback, index, abort, options);
  const attach = (
    video: HTMLVideoElement,
    start = 0,
    onFailure?: (error: unknown) => void,
  ) =>
    attachDash(
      video,
      start,
      plan,
      {
        segment,
        visible: (s) => playback.visible(s),
        clear: () => playback.clear(),
      },
      signal,
      onFailure,
      events,
    );
  async function preview(seconds: number, request: AbortSignal) {
    const abort = AbortSignal.any([signal, request]);
    const init = await segment(plan.init, abort);
    const part = await segment(
      plan.entries[plan.position(seconds)]!.index,
      abort,
    );
    return new Blob([init, part], { type: "video/mp4" });
  }
  return Object.assign(attach, { preview });
}

// Keep the factory stable across quality changes. Each attach owns its
// async preparation so a detached rendition cannot replace its successor.
export function withDash<P extends DashPlayback>(
  fallback: (playback: P, events: DashEvents) => Stream,
  onTransport?: (transport: "DASH" | "HLS") => void,
) {
  return (playback: P, events: DashEvents): Stream => {
    let current: Stream | undefined;
    let failed: ((error: unknown) => void) | undefined;
    const attach = (
      video: HTMLVideoElement,
      start?: number,
      onFailure?: (error: unknown) => void,
    ) => {
      const controller = new AbortController();
      const { signal } = controller;
      let detach: (() => void) | undefined;
      async function prepare() {
        try {
          const dash = await dashStream(
            [playback],
            playback.copy.id,
            signal,
            events,
          );
          if (signal.aborted) return;
          current = dash ?? fallback(playback, events);
          failed = onFailure;
          onTransport?.(dash ? "DASH" : "HLS");
          detach = dash
            ? dash(video, start, onFailure)
            : current(video, start, () => onFailure?.(new DashError("media")));
        } catch (error) {
          if (!signal.aborted) onFailure?.(error);
        }
      }
      void prepare();
      return () => {
        controller.abort();
        detach?.();
        current = undefined;
        failed = undefined;
      };
    };
    async function preview(seconds: number, signal: AbortSignal) {
      if (!current) throw new DOMException("Detached", "AbortError");
      try {
        return await current.preview(seconds, signal);
      } catch (error) {
        if (
          !signal.aborted &&
          ((error instanceof PlaybackError && error.fatal) ||
            error instanceof DashError)
        )
          failed?.(error);
        throw error;
      }
    }
    return Object.assign(attach, { preview });
  };
}
