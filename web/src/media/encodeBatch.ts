import { stagedCopy } from "./stagedCopy";
import { proxy } from "comlink";
import * as api from "../api/generated/client";
import { failed } from "../api/diagnostics";
import { during, type Step } from "../api/failureStep";
import { copyHeight } from "../shared/playbackQuality";
import { checkedProfile } from "./packageVideo";
import { copyWriter, publishCopy } from "./copyWriter";
import type { CopyPlan } from "./runCopyPlans";
import { inWorker } from "./segmentWorker";
import type { VideoInput } from "./videoInput";

function waitingFor(source: Promise<string>, fail: (e: unknown) => void) {
  let waiting = true;
  void source.then(() => {
    waiting = false;
    return undefined;
  }, fail);
  return () => waiting;
}

function destination(
  { height, plan, monitor }: CopyPlan,
  source: Promise<string>,
  request: AbortSignal,
  progress: (fraction: number) => void,
) {
  if (monitor) request = AbortSignal.any([request, monitor.signal]);
  const failure = new AbortController();
  const signal = AbortSignal.any([request, failure.signal]);
  const count = plan.segments! + 1;
  async function reserve() {
    const version = await source;
    signal.throwIfAborted();
    const { id } = await during("COPY_RESERVE", () =>
      api.beginPlayback(version, { count, height }, { signal }),
    );
    if (!id) throw Error("재생 사본 ID 없음");
    const context = { id, source: version, height: copyHeight(height) };
    return {
      context,
      ...copyWriter(
        context,
        signal,
        failure,
        (i) => {
          monitor?.upload((i + 1) / count);
          progress((i + 1) / count);
        },
        (i) => monitor?.encrypt((i + 1) / count),
      ),
    };
  }
  const fail = (error: unknown) => failure.abort(error);
  const waiting = waitingFor(source, fail);
  const queue = stagedCopy(height, signal, fail, monitor?.stage);
  let reservation: ReturnType<typeof reserve> | undefined;
  return {
    async save(data: ArrayBuffer, index: number) {
      if (signal.aborted) return;
      try {
        if (!reservation) {
          reservation = reserve();
          void reservation.catch(fail);
        }
        await queue.save(reservation, data, index, waiting());
      } catch (error) {
        fail(error);
      }
    },
    async finish(durations: number[] | null) {
      let writer: Awaited<typeof reservation>;
      try {
        try {
          writer = await reservation;
        } finally {
          await queue.drain();
        }
        await writer?.drain();
        signal.throwIfAborted();
        if (durations && writer) {
          await publishCopy(
            writer.context,
            writer.salt,
            durations,
            count,
            height,
            signal,
          );
          return true;
        }
      } catch (error) {
        fail(error);
        failed(error, "COPY", request);
      }
      if (writer) await api.cancel(writer.context.id).catch(() => {});
      // Only codec failures may restart with the default encoder and fresh keys.
      return signal.aborted ? false : null;
    },
    signal,
  };
}

async function convert(
  file: VideoInput,
  plans: CopyPlan[],
  targets: ReturnType<typeof destination>[],
  downscale: boolean,
  signal: AbortSignal,
) {
  const profiles = plans.map(({ height, plan }) =>
    checkedProfile(plan, height)!,
  );
  let emitted = false;
  const attempt = (software: boolean) =>
    inWorker<number[] | Step>(
      file,
      signal,
      (worker, input) =>
        worker.encode(
          input,
          profiles,
          downscale,
          proxy((i: number, data: ArrayBuffer, index: number) => {
            emitted = true;
            return targets[i]!.save(data, index);
          }),
          software,
        ),
      (seconds) => plans.forEach((p) => p.monitor?.encode(seconds)),
    );
  const result = await attempt(false);
  if (
    !downscale ||
    result !== "CONVERSION_RUN" ||
    emitted ||
    signal.aborted ||
    targets.some((t) => t.signal.aborted)
  )
    return result;
  plans.forEach((p) => p.monitor?.start("WebCodecs · 소프트웨어", result));
  return attempt(true);
}

// Reservation still requires a published source. Local copies can stage encrypted fragments meanwhile.
export async function encodeBatch(
  file: VideoInput,
  source: Promise<string>,
  plans: CopyPlan[],
  downscale: boolean,
  signal: AbortSignal,
  report: (i: number, n: number) => void,
) {
  plans.forEach((p) => p.monitor?.start("WebCodecs"));
  const targets = plans.map((plan, i) =>
    destination(plan, source, signal, (n) => report(i, n)),
  );
  const stop = new AbortController();
  for (const target of targets)
    target.signal.addEventListener(
      "abort",
      () => {
        if (targets.every((t) => t.signal.aborted)) stop.abort();
      },
      { once: true },
    );
  if (targets.every((t) => t.signal.aborted)) return targets.map(() => false);
  let durations: number[] | null = null;
  try {
    const result = await convert(
      file,
      plans,
      targets,
      downscale,
      AbortSignal.any([signal, stop.signal]),
    );
    if (Array.isArray(result)) durations = result;
    else if (result) plans.forEach((p) => p.monitor?.fallback(result));
  } catch (error) {
    if (!signal.aborted && !targets.every((t) => t.signal.aborted))
      failed(error, "COPY", signal);
    await Promise.all(targets.map((t) => t.finish(null)));
    return targets.map(() => false);
  }
  return Promise.all(targets.map((t) => t.finish(durations)));
}
