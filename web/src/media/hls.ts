import { mark } from "../api/failureStep";
import HlsPlayer, {
  ErrorTypes,
  Events,
  LoadStats,
  type ErrorData,
  type LoaderContext,
  type LoaderConfiguration,
  type LoaderCallbacks,
} from "hls.js";
import { FORWARD_BUFFER_BYTES, hasForwardRoom } from "./forwardBuffer";
import { PlaybackError, type Playback, type TransferSample } from "./playback";
import { COPY_CHECK_MS, type Stream, type StreamEvents } from "./stream";

function playlist(durations: number[]) {
  return [
    "#EXTM3U",
    "#EXT-X-VERSION:7",
    "#EXT-X-PLAYLIST-TYPE:VOD",
    "#EXT-X-TARGETDURATION:" + Math.ceil(Math.max(...durations)),
    '#EXT-X-MAP:URI="0.m4s"',
    ...durations.map((d, i) => "#EXTINF:" + d + ",\n" + (i + 1) + ".m4s"),
    "#EXT-X-ENDLIST",
  ].join("\n");
}
function terminal(error: unknown): error is PlaybackError {
  return error instanceof PlaybackError && error.kind !== "network";
}
function loader(
  list: string,
  segment: Playback["segment"],
  fatal: (error?: PlaybackError) => void,
) {
  return class AuthenticatedLoader {
    stats = new LoadStats();
    context: LoaderContext | null = null;
    controller = new AbortController();
    destroy() {
      this.abort();
    }
    abort() {
      this.stats.aborted = true;
      this.controller.abort();
    }
    load(
      ctx: LoaderContext,
      _config: LoaderConfiguration,
      callbacks: LoaderCallbacks<LoaderContext>,
    ) {
      this.context = ctx;
      this.stats.loading.start = performance.now();
      const url = ctx.url;
      const index = /\/(\d+)\.m4s$/.exec(url);
      const task = index
        ? segment(Number(index[1]), this.controller.signal)
        : Promise.resolve(list);
      task
        .then((data) => {
          if (this.stats.aborted) return;
          this.stats.loading.first = this.stats.loading.end = performance.now();
          this.stats.loaded = this.stats.total =
            typeof data === "string" ? data.length : data.byteLength;
          return callbacks.onSuccess({ url, data }, this.stats, ctx, null);
        })
        .catch((error: unknown) => {
          if (!this.stats.aborted && terminal(error)) {
            fatal(error);
            return;
          }
          if (!this.stats.aborted)
            callbacks.onError(
              { code: 0, text: "구간 로드 실패" },
              ctx,
              null,
              this.stats,
            );
        });
    }
  };
}

function bufferedAhead(video: HTMLVideoElement) {
  const { buffered, currentTime } = video;
  for (let i = 0; i < buffered.length; i++) {
    if (
      buffered.start(i) <= currentTime + 0.05 &&
      buffered.end(i) > currentTime
    )
      return buffered.end(i) - currentTime;
  }
  return 0;
}

// HLS uses maxBufferSize to estimate a duration, so also count actual media
// payload in the contiguous range. Reserve room for one maximum-size read.
function limitForward(
  hls: HlsPlayer,
  video: HTMLVideoElement,
  signal: AbortSignal,
) {
  const fragments = new Map<
    number,
    { start: number; end: number; bytes: number }
  >();
  function update() {
    const ahead = bufferedAhead(video);
    const now = video.currentTime;
    let bytes = 0;
    for (const [sn, part] of fragments) {
      if (part.end <= now - 10) fragments.delete(sn);
      else if (part.end > now && part.start < now + ahead) bytes += part.bytes;
    }
    if (ahead > 0.25 && !hasForwardRoom(bytes)) hls.pauseBuffering();
    else if (!hls.bufferingEnabled) hls.resumeBuffering();
  }
  hls.on(Events.FRAG_BUFFERED, (_, { frag }) => {
    if (typeof frag.sn !== "number") return;
    fragments.set(frag.sn, {
      start: frag.start,
      end: frag.end,
      bytes: frag.stats.loaded,
    });
    update();
  });
  video.addEventListener("timeupdate", update, { signal });
}

function measureTransfers(
  segment: Playback["segment"],
  video: HTMLVideoElement,
  signal: AbortSignal,
  events?: StreamEvents,
) {
  let generation = 0;
  const pending = new Map<number, TransferSample>();
  const read: Playback["segment"] = (index, request) =>
    segment(
      index,
      request,
      events && index
        ? {
            generation,
            onTransfer(sample) {
              if (!signal.aborted && sample.generation === generation)
                pending.set(index, sample);
            },
          }
        : undefined,
    );
  function track(hls: HlsPlayer) {
    hls.on(Events.FRAG_BUFFERED, (_, { frag }) => {
      if (signal.aborted || typeof frag.sn !== "number") return;
      const index = frag.sn + 1;
      const sample = pending.get(index);
      pending.delete(index);
      if (sample && !video.seeking)
        events?.onBuffered(sample, bufferedAhead(video));
    });
    function seek() {
      generation++;
      pending.clear();
      events?.onSeek();
      hls.stopLoad();
      hls.startLoad(video.currentTime);
    }
    // HLS seeks to startPosition itself while attaching a new source.
    video.addEventListener(
      "loadeddata",
      () => {
        video.addEventListener("seeking", seek, { signal });
      },
      { once: true, signal },
    );
  }
  return { read, track };
}
export class HlsDecodeError extends PlaybackError {
  constructor(error: MediaError) {
    super("media", error);
  }
}

function hlsError(data: ErrorData, video: HTMLVideoElement) {
  return mark(
    new PlaybackError(
      data.type === ErrorTypes.NETWORK_ERROR ? "network" : "media",
      data.error,
    ),
    video.seeking
      ? "SEEK"
      : data.frag
        ? "SEGMENT_LOAD"
        : video.readyState
          ? "PLAYBACK"
          : "HLS_INIT",
  );
}
function previewFor(
  { timeline, segment }: Playback,
  getFailure: () => ((error: PlaybackError) => void) | undefined,
) {
  return async function preview(seconds: number, abort: AbortSignal) {
    const index =
      timeline.find((t) => t.start + t.duration > seconds)?.index ??
      timeline.length;
    const report = getFailure();
    try {
      const init = await segment(0, abort);
      const part = await segment(index, abort);
      return new Blob([init, part], { type: "video/mp4" });
    } catch (error) {
      if (!abort.aborted && terminal(error)) report?.(error);
      throw error;
    }
  };
}
export function hlsStream(playback: Playback, events?: StreamEvents): Stream {
  const { timeline, segment } = playback;
  const list = playlist(timeline.map(({ duration }) => duration));
  let previewFailure: ((error: PlaybackError) => void) | undefined;
  const preview = previewFor(playback, () => previewFailure);
  const attach = (
    video: HTMLVideoElement,
    start?: number,
    onFailure?: (error?: PlaybackError) => void,
  ) => {
    const checks = new AbortController();
    const fatal = (error?: PlaybackError) => {
      if (!checks.signal.aborted) onFailure?.(error);
    };
    previewFailure = fatal;
    let timer: number;
    async function check() {
      try {
        if (!(await playback.visible(checks.signal)))
          return fatal(new PlaybackError("missing-copy"));
      } catch (error) {
        if (terminal(error)) return fatal(error);
      }
      if (!checks.signal.aborted)
        timer = window.setTimeout(() => void check(), COPY_CHECK_MS);
    }
    timer = window.setTimeout(() => void check(), COPY_CHECK_MS);
    let player: HlsPlayer | undefined;
    function stop() {
      if (checks.signal.aborted) return;
      clearTimeout(timer);
      checks.abort();
      player?.destroy();
    }
    try {
      const { read, track } = measureTransfers(
        segment,
        video,
        checks.signal,
        events,
      );
      const hls = new HlsPlayer({
        loader: loader(list, read, fatal),
        startPosition: start ?? -1,
        backBufferLength: 10,
        frontBufferFlushThreshold: 20,
        maxBufferLength: 20,
        maxMaxBufferLength: 20,
        maxBufferSize: FORWARD_BUFFER_BYTES,
      });
      player = hls;
      limitForward(hls, video, checks.signal);
      hls.on(Events.ERROR, (_, data) => {
        if (data.fatal) fatal(hlsError(data, video));
      });
      track(hls);
      // A native decoder failure can precede HLS reporting a buffer error.
      video.addEventListener(
        "error",
        () => {
          const error = video.error;
          if (error && error.code === MediaError.MEDIA_ERR_DECODE)
            fatal(
              mark(
                new HlsDecodeError(error),
                video.seeking ? "SEEK" : "PLAYBACK",
              ),
            );
        },
        { signal: checks.signal },
      );
      hls.attachMedia(video);
      hls.loadSource(location.origin + "/local/stream.m3u8");
    } catch (error) {
      stop();
      onFailure?.(mark(new PlaybackError("media", error), "HLS_INIT"));
    }
    return stop;
  };
  return Object.assign(attach, { preview });
}
