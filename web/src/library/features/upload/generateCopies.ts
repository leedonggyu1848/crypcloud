import { packageVideo, type VideoOptions } from "../../../media/packageVideo";
import type { UploadRow } from "./uploads";

export function selectedPlans(row: UploadRow, options: VideoOptions) {
  if (row.skipCopy) return [];
  const chosen = options.qualities.filter(({ height }) =>
    row.heights?.includes(height),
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
  const results: string[] = [];
  for (const [i, { height, plan }] of selected.entries()) {
    try {
      await packageVideo(
        file,
        source,
        secure,
        signal,
        (n) => report((i + n) / selected.length),
        plan,
        height,
      );
      if (height) results.push(height + "p 완료");
    } catch {
      if (signal.aborted)
        throw Error(
          [
            ...results,
            "사본 생성을 취소했습니다. 저장한 원본은 다운로드할 수 있습니다.",
          ].join(" · "),
        );
      results.push(height ? height + "p 실패" : "재생 사본 실패");
    }
  }
  return results;
}
