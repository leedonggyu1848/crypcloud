import { serverEncoding } from "../../../media/serverEncoding";
import { copyHeight } from "../../../shared/playbackQuality";
import { packageVideo, type VideoOptions } from "../../../media/packageVideo";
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
  if (!secure) {
    const heights = selected.map((c) => copyHeight(c.height));
    try {
      const completed = await serverEncoding(source, heights, signal, report);
      return heights.map(
        (h) =>
          (h ? h + "p" : "기본 MP4") +
          (completed.includes(h) ? " 완료" : " 실패"),
      );
    } catch {
      return [
        signal.aborted
          ? "서버 인코딩 취소 요청"
          : "서버 인코딩 상태를 확인할 수 없습니다. 파일 정보에서 사본을 확인하세요.",
      ];
    }
  }
  const results: string[] = [];
  for (const [i, { height, plan }] of selected.entries()) {
    try {
      await packageVideo(
        file,
        source,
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
