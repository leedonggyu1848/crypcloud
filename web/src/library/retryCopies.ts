import { copyHeight } from "../shared/playbackQuality";
import { runCopyPlans, type CopyPlan } from "../media/runCopyPlans";
import { startCopyJob, useCopyJobs } from "./copyJobs";

// The original already exists. Reuse the local File only while unlocked,
// and always reserve fresh tickets for the missing qualities.
export function offerRetry(
  file: File,
  source: string,
  plans: CopyPlan[],
  heights: number[],
) {
  const item = {
    version: source,
    display: file.name,
    mode: "ENCRYPTED",
  } as const;
  function retry(missing: number[]) {
    const chosen = plans.filter((p) => missing.includes(copyHeight(p.height)));
    startCopyJob(
      item,
      missing,
      async (signal, report, observe) =>
        (await runCopyPlans(source, chosen, file, signal, report, observe))
          .completed,
      retry,
    );
  }
  useCopyJobs.setState(({ jobs }) => ({
    jobs: [
      ...jobs,
      {
        id: crypto.randomUUID(),
        source,
        name: file.name,
        encrypted: true,
        heights,
        completed: [],
        progress: 0,
        state: "failed",
        retry: () => retry(heights),
      },
    ],
  }));
}
