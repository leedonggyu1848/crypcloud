import { failed } from "../api/diagnostics";
import type { Item } from "../api/schemas";
import { runCopyPlans, type CopyPlan } from "../media/runCopyPlans";
import type { VideoInput } from "../media/videoInput";
import { copyHeight } from "../shared/playbackQuality";
import { originalBytes } from "../transfer/originalReader";
import { startCopyJob } from "./copyJobs";
import type { View } from "./library";

export async function withOriginal<T>(
  item: Item,
  signal: AbortSignal,
  job: (source: Awaited<ReturnType<typeof originalBytes>>) => Promise<T>,
) {
  const lifetime = new AbortController();
  const stop = () => lifetime.abort();
  signal.throwIfAborted();
  signal.addEventListener("abort", stop, { once: true });
  try {
    const source = await originalBytes(item, lifetime.signal);
    return await job(source);
  } catch (error) {
    failed(error, undefined, signal);
    throw error;
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
  }
}

export function submitSelected(
  item: View,
  choices: CopyPlan[],
  selected: number[],
) {
  const chosen = choices.filter(
    ({ height, plan }) =>
      selected.includes(copyHeight(height)) && !plan.problem,
  );
  if (!chosen.length) return;
  const heights = chosen.map(({ height }) => copyHeight(height));
  startCopyJob(
    item,
    heights,
    async (signal, report, observe) => {
      const run = (input: VideoInput | "server") =>
        runCopyPlans(item.version, chosen, input, signal, report, observe);
      const { completed } =
        item.mode === "PLAIN"
          ? await run("server")
          : await withOriginal(item, signal, run);
      return completed;
    },
    item.mode === "ENCRYPTED"
      ? (missing) => submitSelected(item, chosen, missing)
      : undefined,
  );
}
