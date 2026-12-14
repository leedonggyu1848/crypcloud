import { create } from "zustand";

export type CopyJob = {
  id: string;
  source: string;
  name: string;
  heights: number[];
  progress: number;
  state: "running" | "done" | "failed" | "cancelled";
  completed: number[];
  error?: string;
};

const controllers = new Map<string, AbortController>();
export const useCopyJobs = create<{ jobs: CopyJob[] }>(() => ({ jobs: [] }));

function update(id: string, patch: Partial<CopyJob>) {
  useCopyJobs.setState(({ jobs }) => ({
    jobs: jobs.map((job) => (job.id === id ? { ...job, ...patch } : job)),
  }));
}

export function startCopyJob(
  source: string,
  name: string,
  heights: number[],
  run: (
    signal: AbortSignal,
    progress: (fraction: number) => void,
  ) => Promise<number[]>,
) {
  const id = crypto.randomUUID();
  const controller = new AbortController();
  controllers.set(id, controller);
  useCopyJobs.setState(({ jobs }) => ({
    jobs: [
      ...jobs,
      {
        id,
        source,
        name,
        heights,
        progress: 0,
        state: "running",
        completed: [],
      },
    ],
  }));
  void (async () => {
    try {
      const completed = await run(controller.signal, (progress) =>
        update(id, { progress: Math.max(0, Math.min(1, progress)) }),
      );
      update(id, {
        completed,
        progress: 1,
        state: completed.length === heights.length ? "done" : "failed",
        error:
          completed.length === heights.length
            ? undefined
            : "일부 화질을 생성하지 못했습니다.",
      });
      window.dispatchEvent(new Event("copy-job-finished"));
    } catch (error) {
      update(id, {
        state: controller.signal.aborted ? "cancelled" : "failed",
        error: controller.signal.aborted
          ? undefined
          : error instanceof Error
            ? error.message
            : "사본을 생성하지 못했습니다.",
      });
      window.dispatchEvent(new Event("copy-job-finished"));
    } finally {
      controllers.delete(id);
    }
  })();
}

export function cancelCopyJob(id: string) {
  controllers.get(id)?.abort();
}

export function dismissCopyJob(id: string) {
  useCopyJobs.setState(({ jobs }) => ({
    jobs: jobs.filter((job) => job.id !== id),
  }));
}

window.addEventListener("session-reset", () => {
  for (const controller of controllers.values()) controller.abort();
  useCopyJobs.setState({ jobs: [] });
});
