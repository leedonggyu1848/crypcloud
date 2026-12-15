import { report } from "../api/diagnostics";
import { fallbackProblem, type VideoInput } from "./videoInput";
import { wrap, transfer, proxy, type Remote } from "comlink";

import { copyHeight, qualityHeights } from "../shared/playbackQuality";
import {
  renditionProfiles,
  renditionScopes,
  videoBitrateForHeight,
  type Quality,
} from "./renditions";
import type { Profile, VideoPlan } from "./transcode";
import type { SegmentWorker } from "./segment.worker";
import * as api from "../api/generated/client";
import { keys } from "../vault/keys";
import { sendPart } from "../transfer/sendPart";
import { sha } from "../shared/binary";

async function inWorker<T>(
  file: VideoInput,
  signal: AbortSignal,
  run: (worker: Remote<SegmentWorker>, input: File | null) => Promise<T>,
) {
  signal.throwIfAborted();
  const thread = new Worker(new URL("./segment.worker.ts", import.meta.url), {
    type: "module",
  });
  thread.addEventListener("error", () => report("WORKER"));
  const worker = wrap<SegmentWorker>(thread);
  let rejectAbort: (reason: unknown) => void;
  const aborted = new Promise<never>((_, reject) => {
    rejectAbort = reject;
  });
  const stop = () => rejectAbort(signal.reason);
  signal.addEventListener("abort", stop, { once: true });
  thread.addEventListener("error", () =>
    rejectAbort(Error("영상 처리기를 시작하지 못했습니다.")),
  );
  try {
    async function processInput() {
      if (file instanceof File) return run(worker, file);
      await worker.connect(
        file.size,
        proxy(async (start: number, end: number) => {
          const data = await file.read(start, end);
          return transfer(data, [data]);
        }),
      );
      signal.throwIfAborted();
      return run(worker, null);
    }
    return await Promise.race([processInput(), aborted]);
  } finally {
    signal.removeEventListener("abort", stop);
    thread.terminate();
  }
}
export async function inspectVideo(
  file: VideoInput,
  signal: AbortSignal,
  profile?: Profile,
  server = false,
): Promise<VideoPlan> {
  try {
    return await inWorker(file, signal, (worker, input) =>
      worker.inspect(input, profile, server),
    );
  } catch {
    signal.throwIfAborted();
    return {
      sourceHeight: 0,
      codecs: "형식 미확인",
      audio: false,
      duration: 0,
      bytes: 0,
      problem: "영상을 읽을 수 없습니다. MP4, MOV, WebM 또는 MKV를 확인하세요.",
    };
  }
}

export type VideoOptions = {
  base: VideoPlan;
  qualities: { height: Quality; plan: VideoPlan }[];
};

function serverPlans(input: VideoPlan): VideoOptions {
  const { duration, audio, sourceHeight } = input;
  const estimate = (rate: number) => ({
    ...input,
    bytes: Math.ceil((duration * (rate + (input.audioBitrate ?? 0))) / 8),
  });
  return {
    base: estimate(videoBitrateForHeight(sourceHeight)),
    qualities: renditionProfiles(sourceHeight, duration, audio).map(
      ({ height, videoBitrate }) => ({ height, plan: estimate(videoBitrate) }),
    ),
  };
}

export async function inspectOptions(
  file: VideoInput,
  signal: AbortSignal,
  server = false,
): Promise<VideoOptions> {
  const base = await inspectVideo(file, signal, undefined, server);
  if (server) return serverPlans(base);
  const qualities: VideoOptions["qualities"] = [];
  for (const { height, videoBitrate } of renditionProfiles(
    base.sourceHeight,
    base.duration,
    base.audio,
  )) {
    const plan = await inspectVideo(
      file,
      signal,
      {
        maxHeight: height,
        bitrate: videoBitrate,
      },
      server,
    );
    qualities.push({ height, plan });
  }
  return { base, qualities };
}

function segmentSalt() {
  return btoa(
    String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))),
  );
}

function checkedProfile(plan: VideoPlan, height?: Quality) {
  if (plan.problem) throw Error(plan.problem);
  const { profile } = plan;
  if (
    height !== undefined &&
    (!qualityHeights.includes(height) ||
      profile?.maxHeight !== height ||
      height > plan.sourceHeight)
  )
    throw Error("화질 설정 오류");
  return profile;
}

export async function packageVideo(
  file: VideoInput,
  source: string,
  request: AbortSignal,
  progress: (value: number) => void,
  plan: VideoPlan,
  height?: Quality,
) {
  try {
    await packageAttempt(file, source, request, progress, plan, height);
  } catch (error) {
    if (!(error instanceof WebCodecsFailure)) throw error;
    request.throwIfAborted();
    const problem = fallbackProblem(file, plan.bytes);
    if (problem) throw Error(problem, { cause: error });
    // Never reuse a ticket or encryption salt after sending partial results.
    progress(0);
    await packageAttempt(
      file,
      source,
      request,
      progress,
      { ...plan, ffmpeg: true },
      height,
    );
  }
}

class WebCodecsFailure extends Error {}

async function packageAttempt(
  file: VideoInput,
  source: string,
  request: AbortSignal,
  progress: (value: number) => void,
  plan: VideoPlan,
  height?: Quality,
) {
  const profile = checkedProfile(plan, height);
  const failure = new AbortController();
  const webCodecs = profile && !plan.ffmpeg;
  const signal = AbortSignal.any([request, failure.signal]);
  let ticket: string | undefined;
  try {
    await inWorker(file, signal, async (worker, input) => {
      const remux = webCodecs ? undefined : await worker.start(input, profile);
      const count = (remux?.durations.length ?? plan.segments!) + 1;
      const { id } = await api.beginPlayback(
        source,
        { count, height },
        { signal },
      );
      if (!id) throw Error("재생 사본 ID 없음");
      ticket = id;
      const context = { id, source, height: copyHeight(height) };
      signal.throwIfAborted();
      const salt = segmentSalt();
      let writing = Promise.resolve();
      const save = async (data: ArrayBuffer, index: number) => {
        signal.throwIfAborted();
        const payload = await keys().part(
          "encrypt",
          context,
          salt,
          index,
          transfer(data, [data]),
        );
        const digest = await sha(payload);
        // The worker awaits save before producing another segment.
        await writing;
        signal.throwIfAborted();
        writing = sendPart(
          api.getUploadUrl(id, index),
          payload,
          signal,
          digest,
        ).then(() =>
          signal.aborted ? undefined : progress((index + 1) / count),
        );
        // The next worker result may never arrive after a failed write.
        void writing.catch((error: unknown) => failure.abort(error));
      };
      let durations: number[] | null;
      if (webCodecs) {
        durations = await worker.transcode(input, profile, proxy(save));
      } else {
        durations = remux!.durations;
        await save(remux!.init, 0);
        for (let i = 0; i < durations.length; i++) {
          signal.throwIfAborted();
          await save(await worker.next(i), i + 1);
        }
      }
      await writing;
      signal.throwIfAborted();
      if (!durations) throw new WebCodecsFailure();
      if (durations.length + 1 !== count) throw Error("재생 구간 누락");
      const meta = JSON.stringify({ id, source, salt, durations, height });
      const manifest = await keys().seal(
        renditionScopes(context).manifest,
        meta,
      );
      await api.commit(id, { manifest }, { signal });
    });
  } catch (e) {
    failure.abort(e);
    if (ticket) await api.cancel(ticket).catch(() => {});
    throw e;
  }
}
