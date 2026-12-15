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

function destination(
  { height, plan, monitor }: CopyPlan,
  source: Promise<string>,
  request: AbortSignal,
  progress: (fraction: number) => void,
) {
  monitor?.start("WebCodecs");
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
  let reservation: ReturnType<typeof reserve> | undefined;
  return {
    async save(data: ArrayBuffer, index: number) {
      if (signal.aborted) return;
      try {
        const writer = await (reservation ??= reserve());
        await writer.save(data, index);
      } catch (error) {
        failure.abort(error);
      }
    },
    async finish(durations: number[] | null) {
      let writer: Awaited<ReturnType<typeof reserve>> | undefined;
      try {
        writer = await reservation;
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
        failure.abort(error);
        failed(error, "COPY", request);
      }
      if (writer) await api.cancel(writer.context.id).catch(() => {});
      // Only codec failures may restart with the default encoder and fresh keys.
      return signal.aborted ? false : null;
    },
    signal,
  };
}

// Start reading the local file immediately. The first fragment waits for the
// original to publish before a ticket can be created, bounding speculative work.
export async function encodeBatch(
  file: VideoInput,
  source: Promise<string>,
  plans: CopyPlan[],
  downscale: boolean,
  signal: AbortSignal,
  report: (i: number, n: number) => void,
) {
  const targets = plans.map((plan, i) =>
    destination(plan, source, signal, (n) => report(i, n)),
  );
  const profiles = plans.map(({ height, plan }) =>
    checkedProfile(plan, height)!,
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
    const result = await inWorker<number[] | Step>(
      file,
      AbortSignal.any([signal, stop.signal]),
      (worker, input) =>
        worker.encode(
          input,
          profiles,
          downscale,
          proxy((i: number, data: ArrayBuffer, index: number) =>
            targets[i]!.save(data, index),
          ),
        ),
      (seconds) => plans.forEach((p) => p.monitor?.encode(seconds)),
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
