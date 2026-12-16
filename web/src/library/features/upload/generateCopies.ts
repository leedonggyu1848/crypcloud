import type { Observe } from "../../../media/copyActivity";
import { qualityLabel } from "../../../shared/playbackQuality";
import { runCopyPlans, type CopyPlan } from "../../../media/runCopyPlans";
import type { UploadNotice, UploadRow } from "./uploads";

export async function generateCopies(
  row: UploadRow,
  selected: CopyPlan[],
  source: string | Promise<string>,
  signal: AbortSignal,
  report: (fraction: number, completed?: number[]) => void,
  observe?: Observe,
): Promise<UploadNotice> {
  const { file, secure } = row;
  const cancelled = new Set<number>();
  let outcome;
  try {
    outcome = await runCopyPlans(
      source,
      selected,
      secure ? file : "server",
      signal,
      secure ? (fraction) => report(fraction) : report,
      observe
        ? (rows) => {
            for (const r of rows)
              if (r.state === "cancelled") cancelled.add(r.height);
            observe(rows);
          }
        : undefined,
    );
  } catch (error) {
    if (secure) throw error;
    return {
      warning: true,
      text: signal.aborted
        ? "서버 인코딩 취소 요청"
        : "서버 인코딩 상태를 확인할 수 없습니다. 파일 정보에서 추가 화질을 확인하세요.",
    };
  }
  const messages = outcome.results.flatMap(({ height, success }) => {
    if (cancelled.has(height) && !success)
      return [qualityLabel(height) + " 취소됨"];
    if (secure && !height) return success ? [] : ["추가 화질 생성 실패"];
    return [qualityLabel(height) + (success ? " 완료" : " 실패")];
  });
  if (secure && signal.aborted)
    throw Error([...messages, "추가 화질 생성을 취소했습니다."].join(" · "));
  await retryFailed(
    observe,
    row,
    source,
    selected,
    signal,
    outcome.results,
    cancelled,
  );
  return {
    text: messages.join(" · "),
    warning: outcome.results.some((result) => !result.success),
  };
}
async function retryFailed(
  observe: Observe | undefined,
  { file, secure }: UploadRow,
  source: string | Promise<string>,
  selected: CopyPlan[],
  signal: AbortSignal,
  results: { height: number; success: boolean }[],
  cancelled: Set<number>,
) {
  if (observe && secure && !signal.aborted) {
    const missing = results
      .filter((r) => !r.success && !cancelled.has(r.height))
      .map((r) => r.height);
    if (missing.length) {
      const { offerRetry } = await import("../../retryCopies");
      const version = await source;
      if (!signal.aborted) offerRetry(file, version, selected, missing);
    }
  }
}
