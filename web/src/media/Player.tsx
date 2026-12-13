import Video, { type Stream } from "./Video";
import { playbackSchema } from "../api/schemas";
import { useCallback, useEffect, useState } from "react";
import HlsPlayer, {
  Events,
  LoadStats,
  type LoaderContext,
  type LoaderConfiguration,
  type LoaderCallbacks,
} from "hls.js";
import { describe } from "../api/generated/client";
import { keys } from "../vault/keys";
import { readPart } from "../transfer/parts";
import type { Item } from "../api/schemas";

async function prepare(item: Item, signal: AbortSignal) {
  if (!item.playback) throw Error("재생 사본 없음");
  const id = item.playback;
  const { manifest, digests } = await describe(id, { signal });
  const encrypted = item.mode === "ENCRYPTED";
  const meta = playbackSchema.parse(
    JSON.parse(
      encrypted ? await keys().open("playback/" + id, manifest!) : manifest!,
    ),
  );
  const durations: number[] = meta.durations;
  if (
    meta.source !== item.version ||
    meta.id !== id ||
    !digests ||
    durations.length + 1 !== digests.length ||
    !durations.every((d) => Number.isFinite(d) && d > 0)
  )
    throw Error("잘못된 재생 정보");
  const list = [
    "#EXTM3U",
    "#EXT-X-VERSION:7",
    "#EXT-X-PLAYLIST-TYPE:VOD",
    "#EXT-X-TARGETDURATION:" + Math.ceil(Math.max(...durations)),
    '#EXT-X-MAP:URI="0.m4s"',
    ...durations.map((d, i) => "#EXTINF:" + d + ",\n" + (i + 1) + ".m4s"),
    "#EXT-X-ENDLIST",
  ].join("\n");
  const source = { version: id, mode: item.mode, salt: meta.salt, digests };
  function segment(index: number, abort: AbortSignal) {
    return readPart(source, index, abort);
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
        .catch(() => {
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
  return (video: HTMLVideoElement, start?: number, onFailure?: () => void) => {
    const preview = start !== undefined;
    const hls = new HlsPlayer({
      loader: AuthenticatedLoader,
      startPosition: start ?? -1,
      backBufferLength: preview ? 0 : 10,
      maxBufferLength: preview ? 1 : 20,
      maxBufferSize: preview ? 1 : 64 * 1024 * 1024,
    });
    hls.on(Events.ERROR, (_, data) => {
      if (data.fatal) onFailure?.();
    });
    hls.attachMedia(video);
    hls.loadSource(location.origin + "/local/stream.m3u8");
    return () => hls.destroy();
  };
}

export default function Player({ file }: { file: Item }) {
  const [stream, setStream] = useState<Stream>();
  const [failed, fail] = useState(false);
  const handleFailure = useCallback(() => fail(true), []);
  useEffect(() => {
    const controller = new AbortController();
    prepare(file, controller.signal)
      .then((source) => {
        return controller.signal.aborted ? undefined : setStream(() => source);
      })
      .catch(() => {
        if (!controller.signal.aborted) fail(true);
      });
    return () => controller.abort();
  }, [file]);
  if (failed)
    return (
      <p role="alert">
        이 영상의 스트리밍을 시작할 수 없습니다. 원본을 다운로드하세요.
      </p>
    );
  return stream && <Video source={stream} onFailure={handleFailure} />;
}
