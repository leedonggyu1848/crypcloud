import { copyHeight, type Quality } from "../shared/playbackQuality";
import { packageVideo } from "./packageVideo";
import { serverEncoding } from "./serverEncoding";
import type { VideoPlan } from "./transcode";
import type { VideoInput } from "./videoInput";

export type CopyPlan = {
  height: Quality | undefined;
  plan: VideoPlan;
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

export async function runCopyPlans(
  source: string,
  plans: CopyPlan[],
  input: VideoInput | "server",
  signal: AbortSignal,
  report: (fraction: number, completed?: number[]) => void,
) {
  if (!plans.length) return outcomes([], []);
  if (input === "server") {
    const heights = plans.map(({ height }) => copyHeight(height));
    const completed = await serverEncoding(source, heights, signal, report);
    return outcomes(heights, completed);
  }

  const attempted: number[] = [];
  const completed: number[] = [];
  for (const [index, { height, plan }] of plans.entries()) {
    if (signal.aborted) break;
    const value = copyHeight(height);
    try {
      await packageVideo(
        input,
        source,
        signal,
        (fraction) => report((index + fraction) / plans.length),
        plan,
        height,
      );
      completed.push(value);
    } catch {
      if (signal.aborted) break;
    }
    attempted.push(value);
    report((index + 1) / plans.length, [...completed]);
  }
  return outcomes(attempted, completed);
}
