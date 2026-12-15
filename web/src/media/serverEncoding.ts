import { ApiError } from "../api/http";
import {
  cancelEncoding,
  encodeVideo,
  encodingStatus,
} from "../api/generated/client";
import { z } from "zod";
import { copyHeights, MAX_PLAYBACK_COPIES } from "../shared/playbackQuality";

const batch = z
  .array(z.literal(copyHeights))
  .max(MAX_PLAYBACK_COPIES)
  .refine((heights) => new Set(heights).size === heights.length);
const requested = batch.min(1);
const status = z.object({
  job: z.uuid(),
  state: z.enum(["queued", "running", "cancelled", "done", "failed"]),
  progress: z.number().min(0).max(1),
  completed: batch,
});

export async function serverEncoding(
  source: string,
  heights: number[],
  signal: AbortSignal,
  progress: (fraction: number, completed?: number[]) => void,
) {
  signal.throwIfAborted();
  // Get the ticket even when cancelled during submission so DELETE can target it.
  let current = status.parse(
    await encodeVideo(source, requested.parse(heights)),
  );
  const { job } = current;
  try {
    while (current.state === "queued" || current.state === "running") {
      signal.throwIfAborted();
      progress(current.progress, current.completed);
      await new Promise((resolve) => setTimeout(resolve, 700));
      signal.throwIfAborted();
      current = await poll(source, job, signal);
      if (current.job !== job) throw Error("잘못된 인코딩 작업입니다.");
    }
    progress(current.progress, current.completed);
    if (current.state === "cancelled")
      throw new DOMException("취소됨", "AbortError");
    return current.completed;
  } finally {
    if (signal.aborted) await cancelEncoding(source, job).catch(() => {});
  }
}

async function poll(source: string, job: string, signal: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      return status.parse(await encodingStatus(source, job, { signal }));
    } catch (error) {
      if (!(
        error instanceof TypeError ||
        (error instanceof ApiError && error.status >= 500)
      ))
        throw error;
      if (attempt === 3)
        throw Error(
          "서버 작업이 계속될 수 있습니다. 파일 정보에서 사본을 확인하세요.",
          { cause: error },
        );
      await new Promise((resolve) => setTimeout(resolve, 700 * (attempt + 1)));
    }
  }
}
