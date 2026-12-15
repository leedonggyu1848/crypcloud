import { failed, recovered } from "../api/diagnostics";
import { during, mark, type Step } from "../api/failureStep";
import { fallbackProblem, type VideoInput } from "./videoInput";
import { inWorker } from "./segmentWorker";
import { transfer, proxy, type Remote } from "comlink";

import { copyHeight, qualityHeights } from "../shared/playbackQuality";
import {
  renditionProfiles,
  renditionScopes,
  videoBitrateForHeight,
  type Quality,
  type RenditionContext,
} from "./renditions";
import type { Profile, VideoPlan } from "./transcode";
import type { SegmentWorker } from "./segment.worker";
import * as api from "../api/generated/client";
import { keys } from "../vault/keys";
import { sendPart } from "../transfer/sendPart";
import { sha } from "../shared/binary";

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
  } catch (error) {
    signal.throwIfAborted();
    failed(error, "ANALYZE", signal);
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
) {
  let first = plan.first;
  try {
    try {
      await packageAttempt(file, source, request, progress, plan, height);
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
        { ...plan, ffmpeg: true },
        height,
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
  webCodecs: boolean,
  source: string,
  plan: VideoPlan,
  height: Quality | undefined,
  signal: AbortSignal,
) {
  const remux = webCodecs ? undefined : await worker.start(input, plan.profile);
  if (remux && "failure" in remux)
    throw mark(Error("영상 처리 실패"), remux.failure);
  const count = (remux?.durations.length ?? plan.segments!) + 1;
  const { id } = await during("COPY_RESERVE", () =>
    api.beginPlayback(source, { count, height }, { signal }),
  );
  if (!id) throw mark(Error("재생 사본 ID 없음"), "COPY_RESERVE");
  return { id, remux, count };
}

export function copyWriter(
  context: RenditionContext,
  signal: AbortSignal,
  failure: AbortController,
  progress: (index: number) => void,
) {
  const salt = segmentSalt();
  const pending = new Set<Promise<void>>();
  let completed = 0;
  const save = async (data: ArrayBuffer, index: number) => {
    signal.throwIfAborted();
    const payload = await during("COPY_ENCRYPT", () =>
      keys().part("encrypt", context, salt, index, transfer(data, [data])),
    );
    const digest = await sha(payload);
    if (pending.size >= 2) await Promise.race(pending);
    signal.throwIfAborted();
    const writing = during("COPY_UPLOAD", () =>
      sendPart(api.getUploadUrl(context.id, index), payload, signal, digest),
    ).then(() => {
      pending.delete(writing);
      return signal.aborted ? undefined : progress(completed++);
    });
    pending.add(writing);
    void writing.catch((error: unknown) => failure.abort(error));
  };
  return { save, salt, drain: () => Promise.all(pending) };
}

export async function publishCopy(
  context: RenditionContext,
  salt: string,
  durations: number[],
  count: number,
  height: Quality | undefined,
  signal: AbortSignal,
) {
  const { id, source } = context;
  signal.throwIfAborted();
  if (durations.length + 1 !== count)
    throw mark(Error("재생 구간 누락"), "SEGMENT_TIME");
  const meta = JSON.stringify({ id, source, salt, durations, height });
  const manifest = await during("COPY_ENCRYPT", () =>
    keys().seal(renditionScopes(context).manifest, meta),
  );
  await during("COPY_PUBLISH", () => api.commit(id, { manifest }, { signal }));
}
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
      const { id, remux, count } = await reserve(
        worker,
        input,
        !!webCodecs,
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
        (index) => progress((index + 1) / count),
      );
      let durations: number[] | Step;
      if (webCodecs) {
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
            await during(profile ? "FFMPEG_OUTPUT" : "REMUX", () =>
              worker.next(i),
            ),
            i + 1,
          );
        }
      }
      await drain();
      signal.throwIfAborted();
      if (!Array.isArray(durations)) throw new WebCodecsFailure(durations);
      await publishCopy(context, salt, durations, count, height, signal);
    });
  } catch (e) {
    failure.abort(e);
    if (ticket) await api.cancel(ticket).catch(() => {});
    throw e;
  }
}
