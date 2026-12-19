import { activity, type Monitor, type Observe } from "./copyActivity";
import { encodeBatch } from "./encodeBatch";
import { copyHeight, type Quality } from "../shared/playbackQuality";
import { packageVideo } from "./packageVideo";
import { serverEncoding } from "./serverEncoding";
import type { VideoPlan } from "./transcode";
import type { VideoInput } from "./videoInput";

export type CopyPlan = {
  height: Quality | undefined;
  plan: VideoPlan;
  monitor?: Monitor;
};

function outcomes(attempted: number[], completed: number[]) {
  return {
    completed,
    results: attempted.map((height) => ({
      height,
      success: completed.includes(height),
    })),
  };
}

function groupAt(plans: CopyPlan[], index: number) {
  const parallel = navigator.hardwareConcurrency >= 4;
  const eligible = ({ plan }: CopyPlan) =>
    !!plan.profile && !plan.ffmpeg && !!plan.segments && !plan.problem;
  const share = (p: CopyPlan) =>
    eligible(p) &&
    (!p.plan.audio || p.plan.copyAac) &&
    p.plan.sourceHeight > p.plan.profile!.maxHeight;
  const first = plans[index]!;
  const second = plans[index + 1];
  const pair = parallel && second && share(first) && share(second);
  const group = plans.slice(index, index + (pair ? 2 : 1));
  return { group, encode: eligible(first), downscale: !!share(first) };
}

async function finishPlan(
  success: boolean | null | undefined,
  copy: CopyPlan,
  file: VideoInput,
  source: string,
  signal: AbortSignal,
  progress: (n: number) => void,
) {
  if (success !== null || signal.aborted) return success;
  if (copy.monitor) signal = AbortSignal.any([signal, copy.monitor.signal]);
  if (signal.aborted) return false;
  try {
    await packageVideo({
      file,
      source,
      signal,
      progress,
      plan: copy.plan,
      height: copy.height,
      monitor: copy.monitor,
    });
    return true;
  } catch {
    return false;
  }
}

export async function runCopyPlans(
  source: string | Promise<string>,
  plans: CopyPlan[],
  input: VideoInput | "server",
  signal: AbortSignal,
  report: (fraction: number, completed?: number[]) => void,
  observe?: Observe,
) {
  if (input === "server") {
    if (!plans.length) return outcomes([], []);
    const heights = plans.map(({ height }) => copyHeight(height));
    const completed = await serverEncoding(
      await source,
      heights,
      signal,
      report,
    );
    return outcomes(heights, completed);
  }

  if (observe) {
    const changed = () =>
      observe(plans.map((p) => ({ ...p.monitor!.current })));
    plans = plans.map((p) => ({
      ...p,
      monitor: activity(copyHeight(p.height), p.plan, changed),
    }));
    changed();
  }
  return localCopies(source, plans, input, signal, report);
}

async function localCopies(
  source: string | Promise<string>,
  plans: CopyPlan[],
  input: VideoInput,
  signal: AbortSignal,
  report: (fraction: number, completed?: number[]) => void,
) {
  const attempted: number[] = [];
  const completed: number[] = [];
  const version = Promise.resolve(source);
  const fractions = plans.map(() => 0);
  const progress = (index: number, fraction: number) => {
    fractions[index] = Math.max(fractions[index]!, fraction);
    report(fractions.reduce((a, b) => a + b, 0) / plans.length);
  };
  for (let index = 0; index < plans.length && !signal.aborted;) {
    const { group, encode, downscale } = groupAt(plans, index);
    const results = encode
      ? await encodeBatch(input, version, group, downscale, signal, (i, n) =>
          progress(index + i, n),
        )
      : [null];
    const published = typeof source === "string" ? source : await version;
    for (const [offset, copy] of group.entries()) {
      const value = copyHeight(copy.height);
      const success = await finishPlan(
        results[offset],
        copy,
        input,
        published,
        signal,
        (n) => progress(index + offset, n),
      );
      copy.monitor?.finish(!!success);
      if (success) completed.push(value);
      if (signal.aborted && !success) continue;
      attempted.push(value);
      fractions[index + offset] = 1;
      report(fractions.reduce((a, b) => a + b, 0) / plans.length, [
        ...completed,
      ]);
    }
    index += group.length;
  }
  return outcomes(attempted, completed);
}
