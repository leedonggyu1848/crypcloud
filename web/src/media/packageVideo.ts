import { copyWriter, publishCopy } from "./copyWriter";
import type { Monitor } from "./copyActivity";
import { failed, recovered } from "../api/diagnostics";
import { during, stepOf, mark, type Step } from "../api/failureStep";
import { runStream, threadBudget, StreamFailure } from "./streamCopy";
import {
  streamingAvailable,
  fallbackProblem,
  type VideoInput,
} from "./videoInput";
import { inWorker } from "./segmentWorker";
import { proxy, type Remote } from "comlink";

import { copyHeight, qualityHeights } from "../shared/playbackQuality";
import { segmentSeconds, type Quality } from "./renditions";
import type { VideoPlan, Save } from "./transcode";
export {
  inspectVideo,
  inspectOptions,
  type VideoOptions,
} from "./inspectVideo";
import type { SegmentWorker } from "./segment.worker";
import * as api from "../api/generated/client";
export function checkedProfile(plan: VideoPlan, height?: Quality) {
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
  monitor?: Monitor,
) {
  let first = plan.first;
  try {
    try {
      await packageAttempt(
        file,
        source,
        request,
        progress,
        plan,
        height,
        monitor,
      );
    } catch (error) {
      if (!(error instanceof WebCodecsFailure)) throw error;
      first = error.step;
      request.throwIfAborted();
      const problem = fallbackProblem(file, plan.bytes);
      if (problem)
        throw mark(
          Error(problem),
          typeof WebAssembly === "undefined" ? "FFMPEG_LOAD" : "FFMPEG_MEMORY",
        );
      // Never reuse a ticket or encryption salt after sending partial results.
      progress(0);
      await packageAttempt(
        file,
        source,
        request,
        progress,
        { ...plan, ffmpeg: true, first },
        height,
        monitor,
      );
    }
    if (first && !request.aborted) recovered(first);
  } catch (error) {
    failed(error, "COPY", request, first);
    throw error;
  }
}

class WebCodecsFailure extends Error {
  readonly step: Step;
  constructor(step: Step) {
    super();
    this.step = step;
  }
}

async function reserve(
  worker: Remote<SegmentWorker>,
  input: File | null,
  incremental: boolean,
  source: string,
  plan: VideoPlan,
  height: Quality | undefined,
  signal: AbortSignal,
) {
  const remux = incremental
    ? undefined
    : await worker.start(input, plan.profile);
  if (remux && "failure" in remux)
    throw mark(Error("영상 처리 실패"), remux.failure);
  const count = (remux?.durations.length ?? plan.segments!) + 1;
  const { id } = await during("COPY_RESERVE", () =>
    api.beginPlayback(source, { count, height }, { signal }),
  );
  if (!id) throw mark(Error("추가 화질 ID 없음"), "COPY_RESERVE");
  return { id, remux, count };
}

async function packageAttempt(
  file: VideoInput,
  source: string,
  request: AbortSignal,
  progress: (value: number) => void,
  plan: VideoPlan,
  height?: Quality,
  monitor?: Monitor,
) {
  const threads = plan.ffmpeg && streamingAvailable() ? threadBudget() : 1;
  try {
    await writeCopy(
      file,
      source,
      request,
      progress,
      plan,
      threads,
      height,
      monitor,
    );
  } catch (error) {
    const step = retryStep(error);
    if (threads === 1 || !step || request.aborted) throw error;
    monitor?.fallback(step);
    await writeCopy(file, source, request, progress, plan, 1, height, monitor);
  }
}
async function writeCopy(
  file: VideoInput,
  source: string,
  request: AbortSignal,
  progress: (value: number) => void,
  plan: VideoPlan,
  threads: number,
  height?: Quality,
  monitor?: Monitor,
) {
  const profile = checkedProfile(plan, height);
  const failure = new AbortController();
  const streaming = profile && plan.ffmpeg && streamingAvailable();
  const webCodecs = profile && !plan.ffmpeg;
  const signal = AbortSignal.any([request, failure.signal]);
  monitor?.start(engine(plan, threads), plan.first);
  let encoded = 0,
    uploaded = 0;
  function advance(seconds: number) {
    monitor?.encode(seconds);
    if (profile && Number.isFinite(seconds)) {
      encoded = Math.min(1, Math.max(encoded, seconds / plan.duration));
      progress((encoded + uploaded) / 2);
    }
  }
  let ticket: string | undefined;
  try {
    await inWorker(
      file,
      signal,
      async (worker, input) => {
        const { id, remux, count } = await reserve(
          worker,
          input,
          !!webCodecs || !!streaming,
          source,
          plan,
          height,
          signal,
        );
        ticket = id;
        const context = { id, source, height: copyHeight(height) };
        signal.throwIfAborted();
        const { save, salt, drain } = copyWriter(
          context,
          signal,
          failure,
          (index) => {
            uploaded = (index + 1) / count;
            monitor?.upload(uploaded);
            if (profile) advance(index * segmentSeconds);
            else progress(uploaded);
          },
          (index) => monitor?.encrypt((index + 1) / count),
        );
        const durations = await produce(
          worker,
          input,
          file,
          plan,
          threads,
          save,
          failure,
          remux,
          signal,
        );
        await drain();
        signal.throwIfAborted();
        if (!Array.isArray(durations)) throw new WebCodecsFailure(durations);
        await publishCopy(context, salt, durations, count, height, signal);
      },
      advance,
    );
  } catch (e) {
    failure.abort(e);
    if (ticket) await api.cancel(ticket).catch(() => {});
    throw e;
  }
}
async function produce(
  worker: Remote<SegmentWorker>,
  input: File | null,
  file: VideoInput,
  plan: VideoPlan,
  threads: number,
  save: Save,
  failure: AbortController,
  remux: Awaited<ReturnType<typeof reserve>>["remux"],
  signal: AbortSignal,
) {
  const profile = plan.profile;
  let durations: number[] | Step;
  if (profile && plan.ffmpeg && streamingAvailable()) {
    durations = await runStream(
      worker,
      input,
      file,
      plan,
      threads,
      save,
      failure,
    );
  } else if (profile && !plan.ffmpeg) {
    durations = await worker.transcode(
      input,
      profile,
      proxy(async (data: ArrayBuffer, index: number) => {
        try {
          await save(data, index);
        } catch (error) {
          failure.abort(error);
          throw error;
        }
      }),
    );
  } else {
    durations = remux!.durations;
    await save(remux!.init, 0);
    for (let i = 0; i < durations.length; i++) {
      signal.throwIfAborted();
      await save(
        await during(profile ? "FFMPEG_OUTPUT" : "REMUX", () => worker.next(i)),
        i + 1,
      );
    }
  }
  return durations;
}
function engine(plan: VideoPlan, threads: number) {
  if (plan.ffmpeg) return "FFmpeg · " + threads + " 스레드";
  return plan.profile ? "WebCodecs" : "MP4 재포장";
}
function retryStep(error: unknown) {
  const step = stepOf(error);
  if (step === "VIDEO_WORKER") return step;
  if (
    error instanceof StreamFailure &&
    (step === "FFMPEG_LOAD" || step === "FFMPEG_RUN")
  )
    return step;
  return undefined;
}
