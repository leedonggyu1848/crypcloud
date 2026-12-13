import { packageVideo, type VideoOptions } from "../../../media/packageVideo";
import type { UploadRow } from "./uploads";

export async function generateCopies(
  { file, secure, heights }: UploadRow,
  options: VideoOptions,
  source: string,
  signal: AbortSignal,
  report: (fraction: number) => void,
) {
  const selected = heights?.length
    ? options.qualities.filter(({ height }) => heights.includes(height))
    : [{ height: undefined, plan: options.base }];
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
