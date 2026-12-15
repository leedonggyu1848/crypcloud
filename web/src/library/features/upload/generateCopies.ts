import type { VideoOptions } from "../../../media/packageVideo";
import { runCopyPlans } from "../../../media/runCopyPlans";
import type { UploadRow } from "./uploads";

export function selectedPlans(row: UploadRow, options: VideoOptions) {
  if (row.skipCopy) return [];
  const chosen = options.qualities.filter(
    ({ height, plan }) => !plan.problem && row.heights?.includes(height),
  );
  if (options.base.problem || (chosen.length && !row.includeBase))
    return chosen;
  return [{ height: undefined, plan: options.base }, ...chosen];
}

export async function generateCopies(
  row: UploadRow,
  options: VideoOptions,
  source: string,
  signal: AbortSignal,
  report: (fraction: number) => void,
) {
  const { file, secure } = row;
  const selected = selectedPlans(row, options);
  if (!selected.length) return [];
  let outcome;
  try {
    outcome = await runCopyPlans(
      source,
      selected,
      secure ? file : "server",
      signal,
      secure ? (fraction) => report(fraction) : report,
    );
  } catch (error) {
    if (secure) throw error;
    return [
      signal.aborted
        ? "서버 인코딩 취소 요청"
        : "서버 인코딩 상태를 확인할 수 없습니다. 파일 정보에서 사본을 확인하세요.",
    ];
  }
  const messages = outcome.results.flatMap(({ height, success }) => {
    if (secure && !height) return success ? [] : ["재생 사본 실패"];
    return [
      (height ? height + "p" : "기본 MP4") + (success ? " 완료" : " 실패"),
    ];
  });
  if (secure && signal.aborted)
    throw Error(
      [
        ...messages,
        "사본 생성을 취소했습니다. 저장한 원본은 다운로드할 수 있습니다.",
      ].join(" · "),
    );
  return messages;
}
