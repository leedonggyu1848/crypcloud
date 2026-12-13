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
  const list = playlist(durations);
  const source = { version: id, mode: item.mode, salt: meta.salt, digests };
  // Keep verified bytes local to this player. HLS can transfer its input
  // to a worker, so retain immutable Blobs for the seek preview.
  const cached = new Map<number, Blob>();
  let retained = 0;
  async function segment(index: number, abort: AbortSignal) {
    const hit = cached.get(index);
    if (hit) return hit.arrayBuffer();
    const data = await readPart(source, index, abort);
    if (!cached.has(index)) {
      while (retained + data.byteLength > 32 * 1024 * 1024) {
        const oldest = Array.from(cached.keys()).find((i) => i !== 0);
        if (oldest === undefined) break;
        retained -= cached.get(oldest)!.size;
        cached.delete(oldest);
      }
      cached.set(index, new Blob([data]));
      retained += data.byteLength;
    }
    return data;
  }
  async function preview(seconds: number, abort: AbortSignal) {
    let end = 0;
    const i = durations.findIndex((duration) => (end += duration) > seconds);
    const index = i < 0 ? durations.length : i + 1;
    const init = cached.get(0) ?? (await segment(0, abort));
    const part = cached.get(index) ?? (await segment(index, abort));
    return new Blob([init, part], { type: "video/mp4" });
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
  const attach = (
    video: HTMLVideoElement,
    start?: number,
    onFailure?: () => void,
  ) => {
    const hls = new HlsPlayer({
      loader: AuthenticatedLoader,
      startPosition: start ?? -1,
      backBufferLength: 10,
      maxBufferLength: 20,
      maxBufferSize: 64 * 1024 * 1024,
    });
    hls.on(Events.ERROR, (_, data) => {
      if (data.fatal) onFailure?.();
    });
    hls.attachMedia(video);
    hls.loadSource(location.origin + "/local/stream.m3u8");
    return () => hls.destroy();
  };
  return Object.assign(attach, { preview });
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
