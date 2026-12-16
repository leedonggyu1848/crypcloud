import { transfer } from "comlink";
import { during, mark, type Step } from "../api/failureStep";
import type { Request } from "./ffmpegIO";
import type { SegmentWorker } from "./segment.worker";
import type { VideoPlan, Save } from "./transcode";
import type { VideoInput } from "./videoInput";

const BRIDGE_BUFFER_BYTES = 4 * 1024 * 1024;

export class StreamFailure extends Error {
  constructor(step: Step) {
    super("FFmpeg 영상 변환 실패");
    mark(this, step);
  }
}

export function threadBudget() {
  const cpu = navigator.hardwareConcurrency || 1;
  const memory = (navigator as Navigator & { deviceMemory?: number })
    .deviceMemory;
  return cpu < 4 || (memory !== undefined && memory < 4)
    ? 1
    : Math.min(4, Math.floor(cpu / 2));
}

export async function runStream(
  worker: Pick<SegmentWorker, "stream">,
  input: File | null,
  file: VideoInput,
  plan: VideoPlan,
  threads: number,
  save: Save,
  failure: AbortController,
) {
  const { checkFragments } = await import("./checkFragment");
  const check = checkFragments(plan.duration, plan.audio);
  const shared = new SharedArrayBuffer(4 + BRIDGE_BUFFER_BYTES);
  const state = new Int32Array(shared, 0, 1);
  let count = 0;
  const { port1, port2 } = new MessageChannel();
  // A synchronous libav call can block the worker's own event loop. Arm
  // from the page only while encoding, never during reads or uploads.
  let timer: ReturnType<typeof setTimeout> | undefined;
  function watch() {
    clearTimeout(timer);
    if (threads > 1 && !failure.signal.aborted)
      timer = setTimeout(
        () => failure.abort(new StreamFailure("FFMPEG_RUN")),
        45000,
      );
  }
  const exchange = async (request: Request) => {
    clearTimeout(timer);
    let result = -1;
    try {
      failure.signal.throwIfAborted();
      if (request.kind === "save") {
        await during("SEGMENT_TIME", () => check(request.data, request.index));
        await save(request.data, request.index);
        count++;
      } else {
        if (file instanceof File) throw Error("원본 읽기 오류");
        const data = await file.read(
          request.start,
          request.start + request.length,
        );
        failure.signal.throwIfAborted();
        if (data.byteLength !== request.length) throw Error("원본 길이 오류");
        new Uint8Array(shared, 4).set(new Uint8Array(data));
      }
      result = 1;
      watch();
    } catch (error) {
      failure.abort(error);
    } finally {
      Atomics.store(state, 0, result);
      Atomics.notify(state, 0);
    }
  };
  port1.addEventListener("message", (event: MessageEvent<Request | null>) => {
    if (event.data === null) watch();
    else void exchange(event.data);
  });
  port1.start();
  const close = () => {
    clearTimeout(timer);
    port1.close();
    new Uint8Array(shared, 4).fill(0);
  };
  failure.signal.addEventListener("abort", close, { once: true });
  const durations = await worker
    .stream(input, plan.profile!, shared, transfer(port2, [port2]), threads)
    .finally(() => {
      failure.signal.removeEventListener("abort", close);
      close();
    });
  failure.signal.throwIfAborted();
  if (!Array.isArray(durations)) throw new StreamFailure(durations);
  if (count !== durations.length + 1)
    throw mark(Error("영상 조각 누락"), "FFMPEG_OUTPUT");
  return durations;
}
