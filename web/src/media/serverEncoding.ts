import {
  cancelEncoding,
  encodeVideo,
  encodingStatus,
} from "../api/generated/client";
import { z } from "zod";

const status = z.object({
  job: z.uuid(),
  state: z.enum(["queued", "running", "cancelled", "done", "failed"]),
  progress: z.number().min(0).max(1),
  completed: z.array(z.number().int()),
});

export async function serverEncoding(
  source: string,
  heights: number[],
  signal: AbortSignal,
  progress: (fraction: number) => void,
) {
  signal.throwIfAborted();
  // Get the ticket even when cancelled during submission so DELETE can target it.
  let current = status.parse(await encodeVideo(source, heights));
  const { job } = current;
  try {
    while (current.state === "queued" || current.state === "running") {
      signal.throwIfAborted();
      progress(current.progress);
      await new Promise((resolve) => setTimeout(resolve, 700));
      signal.throwIfAborted();
      current = status.parse(await encodingStatus(source, job, { signal }));
      if (current.job !== job) throw Error("잘못된 인코딩 작업입니다.");
    }
    progress(1);
    return current.completed;
  } finally {
    if (signal.aborted) await cancelEncoding(source, job).catch(() => {});
  }
}
