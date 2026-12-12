import { playbackSchema } from "../api/schemas";
import { useEffect, useRef, useState } from "react";
import HlsPlayer, {
  Events,
  LoadStats,
  type LoaderContext,
  type LoaderConfiguration,
  type LoaderCallbacks,
} from "hls.js";
import { describe, getPartUrl } from "../api/generated/client";
import { keys } from "../vault/keys";
import { sha } from "../shared/binary";
import type { Item } from "../api/schemas";
import { send } from "../api/http";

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
  async function segment(index: number, abort: AbortSignal) {
    const res = await send(getPartUrl(id, index), { signal: abort });
    const data = await res.arrayBuffer();
    if ((await sha(data)) !== digests![index]) throw Error("조각 검증 실패");
    return encrypted
      ? keys().part("decrypt", id, meta.salt, index, data)
      : data;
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
  return new HlsPlayer({
    loader: AuthenticatedLoader,
    backBufferLength: 10,
    maxBufferLength: 20,
    maxBufferSize: 64 * 1024 * 1024,
  });
}

export default function Player({ file }: { file: Item }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [failed, fail] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let player: HlsPlayer | undefined;
    prepare(file, controller.signal)
      .then((hls) => {
        if (!ref.current || controller.signal.aborted) {
          hls.destroy();
          return;
        }
        player = hls;
        hls.on(Events.ERROR, (_, data) => {
          if (data.fatal) fail(true);
        });
        hls.attachMedia(ref.current);
        return hls.loadSource(location.origin + "/local/stream.m3u8");
      })
      .catch(() => fail(true));
    return () => {
      controller.abort();
      player?.destroy();
    };
  }, [file]);
  return (
    <>
      {failed && (
        <p role="alert">
          이 영상의 스트리밍을 시작할 수 없습니다. 원본을 다운로드하세요.
        </p>
      )}
      <video ref={ref} controls playsInline autoPlay />
    </>
  );
}
