import HlsPlayer, {
  Events,
  LoadStats,
  type LoaderContext,
  type LoaderConfiguration,
  type LoaderCallbacks,
} from "hls.js";
import { PlaybackError, type Playback } from "./playback";
import type { Stream } from "./Video";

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

export function hlsStream(playback: Playback): Stream {
  const { timeline, segment } = playback;
  const list = playlist(timeline.map(({ duration }) => duration));
  let fatal: ((error?: PlaybackError) => void) | undefined;
  async function preview(seconds: number, abort: AbortSignal) {
    const index =
      timeline.find((t) => t.start + t.duration > seconds)?.index ??
      timeline.length;
    try {
      const init = await segment(0, abort);
      const part = await segment(index, abort);
      return new Blob([init, part], { type: "video/mp4" });
    } catch (error) {
      if (!abort.aborted && terminal(error)) fatal?.(error);
      throw error;
    }
  }
  class AuthenticatedLoader {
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
            fatal?.(error);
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
  }
  const attach = (
    video: HTMLVideoElement,
    start?: number,
    onFailure?: (error?: PlaybackError) => void,
  ) => {
    let stopped = false;
    fatal = (error) => {
      if (!stopped) onFailure?.(error);
    };
    const checks = new AbortController();
    let timer: number;
    async function check() {
      try {
        if (!(await playback.visible(checks.signal)))
          return fatal?.(new PlaybackError("missing-copy"));
      } catch (error) {
        if (terminal(error)) return fatal?.(error);
      }
      if (!stopped) timer = window.setTimeout(() => void check(), 4000);
    }
    timer = window.setTimeout(() => void check(), 4000);
    const hls = new HlsPlayer({
      loader: AuthenticatedLoader,
      startPosition: start ?? -1,
      backBufferLength: 10,
      maxBufferLength: 20,
      maxBufferSize: 64 * 1024 * 1024,
    });
    hls.on(Events.ERROR, (_, data) => {
      if (data.fatal) fatal?.();
    });
    hls.attachMedia(video);
    hls.loadSource(location.origin + "/local/stream.m3u8");
    return () => {
      stopped = true;
      clearTimeout(timer);
      checks.abort();
      hls.destroy();
    };
  };
  return Object.assign(attach, { preview });
}
