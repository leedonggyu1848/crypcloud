import { mark } from "../api/failureStep";
import { MAX_PLAYBACK_COPIES } from "../shared/playbackQuality";
import { buildDash } from "./dash";
import { attachDash, type Reader } from "./dashBuffer";
import { retryDashRead } from "./dashRead";
import type { Stream, StreamEvents as DashEvents } from "./stream";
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
  playback: Reader,
  index: number,
  signal: AbortSignal,
  options?: Observation,
) {
  signal.throwIfAborted();
  const bytes = await playback.segment(index, signal, options);
  signal.throwIfAborted();
  if (!bytes.byteLength) throw new PlaybackError("integrity");
  if (bytes.byteLength > MAX_PART_BYTES) throw new PlaybackError("limit");
  return bytes;
}

async function describe(playback: DashPlayback, signal: AbortSignal) {
  const { createFile, MP4BoxBuffer } = await import("mp4box");
  const init = await retryDashRead(signal, () => read(playback, 0, signal));
  try {
    const movie = createFile(false);
    movie.appendBuffer(MP4BoxBuffer.fromArrayBuffer(init, 0));
    const { videoTracks, audioTracks } = movie.getInfo();
    if (videoTracks.length !== 1 || audioTracks.length > 1)
      throw new PlaybackError("integrity");
    const codecs = [...videoTracks, ...audioTracks]
      .map((track) => track.codec)
      .join(",");
    let end = 0;
    const durations = playback.timeline.map(({ index, start, duration }, i) => {
      if (index !== i + 1 || start !== end)
        throw new PlaybackError("integrity");
      end += duration;
      return duration;
    });
    if (end !== playback.duration || !Number.isSafeInteger(playback.copy.size))
      throw new PlaybackError("integrity");
    return {
      id: playback.copy.id,
      durations,
      codecs,
      bandwidth: Math.ceil((playback.copy.size * 8) / end),
    };
  } catch (error) {
    throw new PlaybackError("integrity", error);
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
  if (!representation) throw new PlaybackError("integrity");
  function part(pattern: string, number: number) {
    const ref = resolve(
      pattern
        .replace("$RepresentationID$", representation!.id)
        .replace("$Number$", String(number)),
    );
    if (ref.id !== id || ref.index !== number)
      throw new PlaybackError("integrity");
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

// Build once from verified copies of the same original. The selector keeps
// the MPD private, and resolves media only through the chosen Playback.
export async function openDashPresentation(
  copies: readonly DashPlayback[],
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  if (typeof MediaSource === "undefined" || !MediaSource.isTypeSupported)
    return undefined;
  if (!copies.length || copies.length > MAX_PLAYBACK_COPIES)
    throw new PlaybackError("integrity");
  const opened = new Map(copies.map((copy) => [copy.copy.id, copy]));
  if (opened.size !== copies.length) throw new PlaybackError("integrity");
  const rows = [];
  for (const playback of opened.values())
    rows.push(await describe(playback, signal));
  signal.throwIfAborted();
  let presentation: ReturnType<typeof buildDash>;
  try {
    presentation = buildDash(rows);
  } catch (error) {
    throw new PlaybackError("integrity", error);
  }
  return (id: string, events?: DashEvents) => {
    signal.throwIfAborted();
    const playback = opened.get(id);
    if (!playback || playback.copy.id !== id)
      throw new PlaybackError("integrity");
    const plan = select(presentation, id);
    if (!MediaSource.isTypeSupported(plan.mime)) return undefined;
    return streamFor(playback, plan, signal, events);
  };
}

// Only capability failures permit HLS fallback.
export async function dashStream(
  copies: readonly DashPlayback[],
  selectedId: string,
  signal: AbortSignal,
  events?: DashEvents,
) {
  const choose = await openDashPresentation(copies, signal);
  return choose?.(selectedId, events);
}

export function streamFor(
  playback: Reader,
  plan: DashPlan,
  signal: AbortSignal,
  events?: DashEvents,
) {
  const segment = (index: number, abort: AbortSignal, options?: Observation) =>
    read(playback, index, abort, options);
  const attach = (
    video: HTMLVideoElement,
    start = 0,
    onFailure?: (error: PlaybackError) => void,
  ) =>
    attachDash(
      video,
      start,
      plan,
      {
        segment,
        visible: playback.visible,
        maxForwardSegments: playback.maxForwardSegments,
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
    let release: (() => void) | undefined;
    let preview: Stream["preview"] | undefined;
    const attach = (
      video: HTMLVideoElement,
      start?: number,
      onFailure?: (error: PlaybackError) => void,
    ) => {
      release?.();
      const controller = new AbortController();
      const { signal } = controller;
      let detach: (() => void) | undefined;
      async function prepare() {
        let stage: "HLS_INIT" | "DASH_INIT" = "DASH_INIT";
        try {
          const dash = await dashStream(
            [playback],
            playback.copy.id,
            signal,
            events,
          );
          if (signal.aborted) return;
          if (!dash) stage = "HLS_INIT";
          const current = dash ?? fallback(playback, events);
          preview = async (seconds, request) => {
            const abort = AbortSignal.any([request, signal]);
            try {
              const blob = await current.preview(seconds, abort);
              abort.throwIfAborted();
              return blob;
            } catch (error) {
              if (
                dash &&
                !abort.aborted &&
                error instanceof PlaybackError &&
                error.kind !== "network"
              )
                onFailure?.(error);
              throw error;
            }
          };
          onTransport?.(dash ? "DASH" : "HLS");
          detach = current(video, start, (error) => {
            if (!signal.aborted)
              onFailure?.(error ?? new PlaybackError("media"));
          });
        } catch (error) {
          if (!signal.aborted)
            onFailure?.(
              mark(
                error instanceof PlaybackError
                  ? error
                  : new PlaybackError("media", error),
                stage,
              ),
            );
        }
      }
      release = () => {
        if (signal.aborted) return;
        controller.abort();
        detach?.();
        preview = undefined;
      };
      void prepare();
      return release;
    };
    return Object.assign(attach, {
      async preview(seconds: number, request: AbortSignal) {
        if (!preview) throw new DOMException("Detached", "AbortError");
        return preview(seconds, request);
      },
    });
  };
}
