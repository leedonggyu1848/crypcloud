import type { Step } from "../api/failureStep";
import type { VideoPlan } from "./transcode";

export type Activity = {
  height: number;
  engine: string;
  started: number;
  updated: number;
  duration: number;
  encoded: number;
  encrypted: number;
  uploaded: number;
  staged?: number;
  first?: Step;
  state: "waiting" | "running" | "failed" | "done" | "cancelled";
  cancel: () => void;
};
export type Observe = (activities: Activity[]) => void;
const reasons: Partial<Record<Step, string>> = {
  FFMPEG_LOAD: "FFmpeg 로딩 실패",
  FFMPEG_RUN: "FFmpeg 실행 실패",
  VIDEO_WORKER: "영상 처리기 시작 실패",
  WEBCODECS_MISSING: "필요한 WebCodecs 기능 없음",
  DECODE_UNSUPPORTED: "원본 코덱 디코딩 미지원",
  AVC_UNSUPPORTED: "H.264 인코딩 미지원",
  AAC_UNSUPPORTED: "AAC 인코딩 미지원",
  SEGMENT_TIME: "구간 시간 불일치",
  SEGMENT_SIZE: "구간 크기 초과",
  CONVERSION_SETUP: "변환 준비 실패",
  CONVERSION_RUN: "변환 실행 실패",
};
export function reason(step?: Step) {
  if (step === "WEBCODECS_MISSING" && !globalThis.isSecureContext)
    return "WebCodecs 사용에는 HTTPS 또는 같은 기기의 localhost 접속이 필요합니다";
  return step && (reasons[step] ?? step);
}
export function activity(height: number, plan: VideoPlan, changed: () => void) {
  const controller = new AbortController();
  const current: Activity = {
    height,
    duration: plan.duration,
    started: 0,
    updated: 0,
    encoded: 0,
    encrypted: 0,
    uploaded: 0,
    engine: "",
    state: "waiting",
    first: plan.first,
    cancel: () => controller.abort(),
  };
  function update(patch: Partial<Activity>) {
    if (controller.signal.aborted && patch.state !== "cancelled") return;
    Object.assign(current, patch, { updated: performance.now() });
    changed();
  }
  controller.signal.addEventListener(
    "abort",
    () => update({ state: "cancelled" }),
    { once: true },
  );
  return {
    signal: controller.signal,
    current,
    start(engine: string, first?: Step) {
      update({
        engine,
        first: current.first ?? first,
        started: performance.now(),
        state: "running",
        encoded: 0,
        encrypted: 0,
        uploaded: 0,
        staged: 0,
      });
    },
    fallback(first: Step) {
      update({ first: current.first ?? first });
    },
    encode(seconds: number) {
      if (Number.isFinite(seconds) && seconds > current.encoded)
        update({ encoded: Math.min(seconds, plan.duration) });
    },
    stage(this: void, count: number) {
      update({ staged: count });
    },
    encrypt(fraction: number) {
      update({ encrypted: fraction });
    },
    upload(fraction: number) {
      update({ uploaded: fraction });
    },
    finish(done: boolean) {
      update({
        state: done ? "done" : "failed",
        ...(done && { encoded: plan.duration }),
      });
    },
  };
}
export type Monitor = ReturnType<typeof activity>;
