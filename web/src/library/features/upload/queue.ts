import { SESSION_RESET_EVENT } from "../../../shared/sessionEvents";
import type { VideoProgress, ObserveVideo } from "./videoProgress";
import { createStore } from "zustand";
import { useEffect, useLayoutEffect, useState } from "react";
import type { Folder } from "../../../api/schemas";
import type { Batch, Environment } from "../../uploadQueue";
import { sendUploads } from "./sendUploads";
import type { UploadNotice } from "./uploads";

export type Job = {
  id: number;
  batch: Batch;
  controller: AbortController;
  progress: number;
  state: "queued" | "running" | "failed";
  error?: string;
  video?: VideoProgress;
  detach?: () => void;
};
type State = { jobs: Job[]; notice?: UploadNotice; completed?: number };

async function execute(
  { batch, controller: { signal } }: Job,
  folders: Folder[],
  report: (n: number) => void,
  observe: ObserveVideo,
) {
  let rows = batch.uploads;
  let notice: UploadNotice | undefined;
  let error = "";
  let failure: unknown;
  try {
    notice = await sendUploads(
      batch,
      folders,
      signal,
      report,
      (result) => {
        rows = result;
      },
      observe,
    );
  } catch (cause) {
    failure = cause;
    error =
      cause instanceof TypeError
        ? "연결을 확인하고 다시 시도하세요."
        : cause instanceof Error && cause.name !== "AbortError"
          ? cause.message
          : "업로드를 중단했습니다.";
  }
  return { rows, notice, error, failure };
}

function requiresUnlock({ uploads, protectFolders, item }: Batch) {
  return (
    protectFolders ||
    item?.mode === "ENCRYPTED" ||
    uploads.some((row) => row.secure || row.file.webkitRelativePath)
  );
}
function createJobs() {
  const store = createStore<State>(() => ({
    jobs: [],
    notice: undefined,
    completed: undefined,
  }));

  function update(controller: AbortController, patch?: Partial<Job>) {
    store.setState(({ jobs }) => ({
      jobs: patch
        ? jobs.map((job) =>
            job.controller === controller ? { ...job, ...patch } : job,
          )
        : jobs.filter((job) => job.controller !== controller),
    }));
  }
  function contains(controller: AbortController) {
    return store.getState().jobs.some((j) => j.controller === controller);
  }
  function onLock() {
    for (const job of store.getState().jobs) {
      if (requiresUnlock(job.batch)) {
        job.controller.abort();
        update(job.controller);
      }
    }
    store.setState({ notice: undefined });
  }
  function reset() {
    for (const job of store.getState().jobs) job.controller.abort();
    store.setState({ jobs: [], notice: undefined, completed: undefined });
  }
  function cancel(job: Job) {
    job.controller.abort();
    if (job.state !== "running") update(job.controller);
  }
  function finish(
    { controller, batch }: Job,
    { rows, error, notice }: Awaited<ReturnType<typeof execute>>,
  ) {
    const { signal } = controller;
    if (
      error &&
      !signal.aborted &&
      rows.some((row) => row.status !== "저장 완료")
    ) {
      update(controller, {
        batch: { ...batch, uploads: rows },
        state: "failed",
        error,
      });
    } else {
      update(controller);
      if (error) notice = { text: error, warning: true };
      if (!notice && signal.aborted)
        notice = { text: "업로드를 취소했습니다.", warning: true };
      if (notice) store.setState({ notice, completed: undefined });
      else
        store.setState({
          completed: batch.uploads.filter((r) => r.status !== "저장 완료")
            .length,
        });
    }
  }
  return { store, update, contains, onLock, reset, cancel, finish };
}

function attachEditor(job: Job, cancel: (job: Job) => void) {
  const { editor } = job.batch;
  if (!editor) return;
  editor.signal.throwIfAborted();
  const abort = () => cancel(job);
  job.detach = () => editor.signal.removeEventListener("abort", abort);
  const { signal } = job.controller;
  editor.signal.addEventListener("abort", abort, { once: true, signal });
  signal.addEventListener("abort", () => editor.finish(signal.reason), {
    once: true,
  });
}

export function createQueue(initial: Environment) {
  let environment = initial;
  let nextId = 0;
  const { store, update, contains, onLock, reset, cancel, finish } =
    createJobs();

  function submit(batch: Batch) {
    const job: Job = {
      id: nextId++,
      batch,
      controller: new AbortController(),
      progress: 0,
      state: "queued",
    };
    attachEditor(job, cancel);
    store.setState(({ jobs }) => ({
      jobs: [...jobs, job],
      notice: undefined,
      completed: undefined,
    }));
    void runNext();
  }
  async function runNext() {
    // The worker can be terminated without resolving its promise. Only a
    // running job still in the queue owns the slot, even after a late reply.
    const { jobs } = store.getState();
    if (jobs.some((j) => j.state === "running")) return;
    const job = jobs.find((j) => j.state === "queued");
    if (!job) return;
    const { controller } = job;
    update(controller, { state: "running" });
    try {
      const result = await execute(
        job,
        environment.folders,
        (progress) => update(controller, { progress }),
        (video) => update(controller, { video }),
      );
      if (!contains(controller)) return;
      await environment.refetch().catch(() => {
        if (contains(controller))
          store.setState({
            notice: { text: "목록을 새로 고치지 못했습니다.", warning: true },
          });
      });
      if (!contains(controller)) return;
      if (!job.batch.editor) return finish(job, result);
      update(controller);
      job.batch.editor.finish(result.failure);
    } finally {
      job.detach?.();
      void runNext();
    }
  }
  function retry(job: Job) {
    if (job.state !== "failed" || !contains(job.controller)) return;
    update(job.controller);
    submit(job.batch);
  }
  return {
    store,
    submit,
    cancel,
    retry,
    reset,
    onLock: () => {
      onLock();
      void runNext();
    },
    configure: (next: Environment) => void (environment = next),
  };
}

export type Queue = ReturnType<typeof createQueue>;
export function useUploadQueue(
  environment: Environment,
  opened: boolean,
  warning?: string,
) {
  const [queue] = useState(() => createQueue(environment));
  useLayoutEffect(() => queue.configure(environment), [queue, environment]);
  useEffect(() => {
    if (warning) queue.reset();
  }, [queue, warning]);
  useEffect(() => {
    window.addEventListener(SESSION_RESET_EVENT, queue.reset);
    return () => {
      window.removeEventListener(SESSION_RESET_EVENT, queue.reset);
      queue.reset();
    };
  }, [queue]);
  useEffect(() => {
    if (opened) return queue.onLock;
    return undefined;
  }, [queue, opened]);
  return queue;
}
