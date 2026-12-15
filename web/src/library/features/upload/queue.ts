import type { Activity, Observe } from "../../../media/copyActivity";
import { createStore } from "zustand";
import { useEffect, useLayoutEffect, useState } from "react";
import type { Folder } from "../../../api/schemas";
import type { Batch, Environment } from "../../uploadQueue";
import { sendUploads } from "./sendUploads";

type Job = {
  batch: Batch;
  controller: AbortController;
  progress: number;
  state: "queued" | "running" | "failed";
  error?: string;
  activities?: Activity[];
  detach?: () => void;
};
type State = { jobs: Job[]; message: string; completed?: number };

async function execute(
  { batch, controller: { signal } }: Job,
  folders: Folder[],
  report: (n: number) => void,
  observe: Observe,
) {
  let rows = batch.uploads;
  let message = "";
  let error = "";
  let failure: unknown;
  try {
    message = await sendUploads(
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
  return { rows, message, error, failure };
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
    message: "",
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
    store.setState({ message: "" });
  }
  function reset() {
    for (const job of store.getState().jobs) job.controller.abort();
    store.setState({ jobs: [], message: "", completed: undefined });
  }
  function cancel(job: Job) {
    job.controller.abort();
    if (job.state !== "running") update(job.controller);
  }
  function finish(
    { controller, batch }: Job,
    { rows, error, message }: Awaited<ReturnType<typeof execute>>,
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
      const result =
        error || message || (signal.aborted ? "업로드를 취소했습니다." : "");
      if (result) store.setState({ message: result });
      else
        store.setState({
          completed: batch.uploads.filter((r) => r.status !== "저장 완료")
            .length,
        });
    }
  }
  return { store, update, contains, onLock, reset, cancel, finish };
}
export function createQueue(initial: Environment) {
  let environment = initial;
  const { store, update, contains, onLock, reset, cancel, finish } =
    createJobs();

  function submit(batch: Batch) {
    const job: Job = {
      batch,
      controller: new AbortController(),
      progress: 0,
      state: "queued",
    };
    const editor = batch.editor;
    if (editor) {
      editor.signal.throwIfAborted();
      const abort = () => cancel(job);
      job.detach = () => editor.signal.removeEventListener("abort", abort);
      editor.signal.addEventListener("abort", abort, {
        once: true,
        signal: job.controller.signal,
      });
      job.controller.signal.addEventListener(
        "abort",
        () => editor.finish(job.controller.signal.reason),
        { once: true },
      );
    }
    store.setState(({ jobs }) => ({
      jobs: [...jobs, job],
      message: "",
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
        (activities) => update(controller, { activities }),
      );
      if (!contains(controller)) return;
      await environment.refetch().catch(() => {
        if (contains(controller))
          store.setState({ message: "목록을 새로 고치지 못했습니다." });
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
    window.addEventListener("session-reset", queue.reset);
    return () => {
      window.removeEventListener("session-reset", queue.reset);
      queue.reset();
    };
  }, [queue]);
  useEffect(() => {
    if (opened) return queue.onLock;
    return undefined;
  }, [queue, opened]);
  return queue;
}
