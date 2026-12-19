import { SESSION_RESET_EVENT } from "../shared/sessionEvents";
import type { Activity, Observe } from "../media/copyActivity";
import type { View } from "./library";
import { create } from "zustand";

export type CopyJob = {
  id: string;
  source: string;
  name: string;
  encrypted: boolean;
  heights: number[];
  progress: number;
  state: "running" | "done" | "failed" | "cancelled";
  completed: number[];
  error?: string;
  activities?: Activity[];
  retry?: () => void;
};

const finishedEvent = "copy-job-finished";

export function onCopyFinished(refresh: () => void, version?: string) {
  function handle(event: Event) {
    if (
      version !== undefined &&
      event instanceof CustomEvent &&
      event.detail !== version
    )
      return;
    refresh();
  }
  window.addEventListener(finishedEvent, handle);
  return () => window.removeEventListener(finishedEvent, handle);
}

const controllers = new Map<string, AbortController>();
export const useCopyJobs = create<{ jobs: CopyJob[] }>(() => ({ jobs: [] }));

function update(id: string, patch: Partial<CopyJob>) {
  useCopyJobs.setState(({ jobs }) => ({
    jobs: jobs.map((job) => (job.id === id ? { ...job, ...patch } : job)),
  }));
}

export function startCopyJob(
  item: Pick<View, "version" | "display" | "mode">,
  heights: number[],
  run: (
    signal: AbortSignal,
    progress: (fraction: number, completed?: number[]) => void,
    observe: Observe,
  ) => Promise<number[]>,
  retry?: (missing: number[]) => void,
) {
  const id = crypto.randomUUID();
  const controller = new AbortController();
  controllers.set(id, controller);
  useCopyJobs.setState(({ jobs }) => ({
    jobs: [
      ...jobs,
      {
        id,
        source: item.version,
        name: item.display,
        encrypted: item.mode === "ENCRYPTED",
        heights,
        progress: 0,
        state: "running",
        completed: [],
      },
    ],
  }));
  void (async () => {
    try {
      const completed = await run(
        controller.signal,
        (progress, published) =>
          update(id, {
            progress: Math.max(0, Math.min(1, progress)),
            ...(published && { completed: [...published] }),
          }),
        (activities) => update(id, { activities }),
      );
      controller.signal.throwIfAborted();
      const complete = completed.length === heights.length;
      update(id, {
        completed,
        retry:
          retry && !complete
            ? () => retry(heights.filter((h) => !completed.includes(h)))
            : undefined,
        progress: 1,
        state: complete ? "done" : "failed",
        error: complete ? undefined : "일부 화질을 생성하지 못했습니다.",
      });
    } catch (error) {
      recordError(id, controller, error);
    } finally {
      controllers.delete(id);
      if (useCopyJobs.getState().jobs.some((job) => job.id === id))
        window.dispatchEvent(
          new CustomEvent(finishedEvent, { detail: item.version }),
        );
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

export function clearEncryptedJobs() {
  const { jobs } = useCopyJobs.getState();
  for (const job of jobs) if (job.encrypted) cancelCopyJob(job.id);
  useCopyJobs.setState({ jobs: jobs.filter((job) => !job.encrypted) });
}

window.addEventListener(SESSION_RESET_EVENT, () => {
  for (const controller of controllers.values()) controller.abort();
  useCopyJobs.setState({ jobs: [] });
});

function recordError(id: string, controller: AbortController, error: unknown) {
  const cancelled =
    controller.signal.aborted ||
    (error instanceof DOMException && error.name === "AbortError");
  update(id, {
    state: cancelled ? "cancelled" : "failed",
    error: cancelled
      ? undefined
      : error instanceof Error
        ? error.message
        : "추가 화질을 생성하지 못했습니다.",
  });
}
