import { wrap } from "comlink";
import type { SegmentWorker } from "../src/media/segment.worker";
import {
  dashStream,
  withDash,
  type DashPlayback,
} from "../src/media/dashStream";

async function checkFallback(playback: DashPlayback, video: HTMLVideoElement) {
  const supports = Object.getOwnPropertyDescriptor(
    MediaSource,
    "isTypeSupported",
  )!;
  let ready!: () => void;
  const attached = new Promise<void>((resolve) => {
    ready = resolve;
  });
  let calls = 0;
  const factory = withDash(() => {
    calls++;
    ready();
    return Object.assign(() => () => {}, { preview: async () => new Blob() });
  });
  const events = { onSeek() {}, onBuffered() {} };
  try {
    MediaSource.isTypeSupported = () => false;
    const failed = Object.assign(Error("auth"), { kind: "auth", fatal: true });
    const locked = {
      ...playback,
      async segment() {
        throw failed;
      },
    };
    const result = await dashStream(
      [locked],
      locked.copy.id,
      new AbortController().signal,
    ).catch((error: unknown) => error);
    if (result !== failed) throw Error("authentication failure was masked");
    const attach = factory(playback, events);
    const cancel = attach(video);
    cancel();
    const stop = attach(video);
    await Promise.race([
      attached,
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]);
    stop();
    if (calls !== 1) throw Error("expected one unsupported MIME fallback");
  } finally {
    Object.defineProperty(MediaSource, "isTypeSupported", supports);
  }
}

async function packageFixture() {
  const thread = new Worker("/src/media/segment.worker.ts", {
    type: "module",
  });
  const worker = wrap<SegmentWorker>(thread);
  const file = document.querySelector("input")!.files![0];
  const { durations, init } = await worker.start(file);
  const parts = [init];
  for (let i = 0; i < durations.length; i++) parts.push(await worker.next(i));
  thread.terminate();
  return { file, init, parts, durations };
}

export async function check() {
  const { file, init, parts, durations } = await packageFixture();
  let duration = 0;
  const timeline = durations.map((seconds, i) => {
    const start = duration;
    duration += seconds;
    return { index: i + 1, start, duration: seconds };
  });
  const reads: number[] = [];
  const primary = {
    copy: { id: crypto.randomUUID(), size: file.size },
    timeline,
    duration,
    visible: async () => true,
    clear() {},
    async segment(i: number) {
      reads.push(i);
      return parts[i].slice(0);
    },
  };
  const other = {
    ...primary,
    copy: { ...primary.copy, id: crypto.randomUUID() },
    async segment(i: number) {
      if (i !== 0) throw Error("wrong representation");
      return init.slice(0);
    },
  };
  const lifetime = new AbortController();
  const stream = await dashStream(
    [other, primary],
    primary.copy.id,
    lifetime.signal,
  );
  if (!stream) throw Error("MSE unavailable");
  const video = document.querySelector("video")!;
  let failure: unknown;
  const fail = (error: unknown) => {
    failure = error;
  };
  function wait(condition: () => boolean) {
    return new Promise<void>((resolve, reject) => {
      const deadline = performance.now() + 6000;
      function poll() {
        if (failure) return reject(failure);
        if (condition()) return resolve();
        if (performance.now() > deadline)
          return reject(
            Error(
              JSON.stringify({
                reads,
                time: video.currentTime,
                ready: video.readyState,
                seeking: video.seeking,
              }),
            ),
          );
        setTimeout(poll, 30);
      }
      poll();
    });
  }
  const stop = stream(video, 0, fail);
  await video.play();
  await wait(() => video.currentTime > 0.3 && video.videoWidth === 320);
  video.pause();
  const initial = reads.slice();
  video.playbackRate = 4;
  await video.play();
  await wait(() => video.currentTime > 9 && video.buffered.start(0) > 0);
  video.pause();
  video.playbackRate = 1;
  for (const target of [21.1, 4.2, 24.1]) {
    video.currentTime = target;
    await wait(
      () =>
        !video.seeking &&
        video.readyState >= 2 &&
        Math.abs(video.currentTime - target) < 0.1,
    );
  }
  await video.play();
  await wait(() => video.ended);
  video.currentTime = 2;
  await wait(() => !video.seeking && video.readyState >= 2);
  const preview = await stream.preview(8, lifetime.signal);
  const previewMatches = preview.size === init.byteLength + parts[3].byteLength;
  stop();
  const factory = withDash(() => {
    throw Error("unexpected fallback");
  });
  const legacy = factory(primary, { onSeek() {}, onBuffered() {} });
  const detach = legacy(video, 12.5, () =>
    fail(Error("legacy playback failed")),
  );
  await wait(
    () => video.readyState >= 2 && !video.seeking && video.currentTime >= 12.4,
  );
  lifetime.abort();
  detach();
  await checkFallback(primary, video);
  return {
    initial,
    previewMatches,
    detached: !video.src,
    segments: durations.length,
  };
}
