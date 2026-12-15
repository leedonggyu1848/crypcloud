import { mark } from "../api/failureStep";
import { wrap, transfer, proxy, type Remote } from "comlink";
import type { VideoInput } from "./videoInput";
import type { SegmentWorker } from "./segment.worker";
export async function inWorker<T>(
  file: VideoInput,
  signal: AbortSignal,
  run: (worker: Remote<SegmentWorker>, input: File | null) => Promise<T>,
  progress?: (seconds: number) => void,
) {
  signal.throwIfAborted();
  let thread: Worker;
  try {
    thread = new Worker(new URL("./segment.worker.ts", import.meta.url), {
      type: "module",
    });
  } catch (error) {
    throw mark(error, "VIDEO_WORKER");
  }
  if (progress)
    thread.addEventListener(
      "message",
      (event: MessageEvent<{ type?: string; seconds: number }>) => {
        if (event.data?.type === "copy-time" && !signal.aborted)
          progress(event.data.seconds);
      },
    );
  const worker = wrap<SegmentWorker>(thread);
  let rejectAbort: (reason: unknown) => void;
  const aborted = new Promise<never>((_, reject) => {
    rejectAbort = reject;
  });
  const stop = () => rejectAbort(signal.reason);
  signal.addEventListener("abort", stop, { once: true });
  thread.addEventListener("error", (event) => {
    event.preventDefault();
    rejectAbort(
      mark(Error("영상 처리기를 시작하지 못했습니다."), "VIDEO_WORKER"),
    );
  });
  try {
    async function processInput() {
      if (file instanceof File) return run(worker, file);
      await worker.connect(
        file.size,
        proxy(async (start: number, end: number) => {
          const data = await file.read(start, end).catch((error: unknown) => {
            rejectAbort(error);
            throw error;
          });
          return transfer(data, [data]);
        }),
      );
      signal.throwIfAborted();
      return run(worker, null);
    }
    return await Promise.race([processInput(), aborted]);
  } finally {
    signal.removeEventListener("abort", stop);
    thread.terminate();
  }
}
