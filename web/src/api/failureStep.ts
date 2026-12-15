import type { OperationReportFirst } from "./generated/client";

export type Step = Exclude<OperationReportFirst, "FFMPEG_RECOVERED">;

// Preserve the exception's identity for cancellation, retry and UI handling.
const steps = new WeakMap<object, Step>();

export function stepOf(error: unknown): Step | undefined {
  for (let depth = 0; error instanceof Error && depth < 8; depth++) {
    const step = steps.get(error);
    if (step) return step;
    error = error.cause;
  }
  return undefined;
}

export function mark<T>(error: T, step: Step): T {
  if (error instanceof Error && !stepOf(error)) steps.set(error, step);
  return error;
}

export async function during<T>(step: Step, work: () => Promise<T>) {
  try {
    return await work();
  } catch (error) {
    throw mark(error, step);
  }
}
