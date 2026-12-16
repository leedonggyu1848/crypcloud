import type { UploadRow } from "../../uploadQueue";
export type { UploadRow } from "../../uploadQueue";

export type UploadNotice = { text: string; warning: boolean };

export function displayName(file: File) {
  return file.webkitRelativePath || file.name;
}

export async function uploadBatch(
  rows: UploadRow[],
  signal: AbortSignal,
  progress: (n: number) => void,
  update: (rows: UploadRow[]) => void,
  send: (
    row: UploadRow,
    report: (n: number) => void,
    saved: () => void,
    resumable: () => void,
  ) => Promise<void>,
  exclusive?: (file: File) => boolean,
) {
  const result = [...rows];
  const queue = rows
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => row.status !== "저장 완료");
  // One worker owns playback jobs. The other two can keep uploading originals.
  const media: typeof queue = [],
    ordinary: typeof queue = [];
  for (const job of queue)
    (exclusive?.(job.row.file) ? media : ordinary).push(job);
  let video = 0,
    next = 0,
    total = 0;
  const failures: unknown[] = [];
  const take = (primary: boolean) =>
    primary && video < media.length ? media[video++] : ordinary[next++];
  const worker = async (primary: boolean) => {
    while (!failures.length && !signal.aborted) {
      const task = take(primary);
      if (!task) break;
      const { row, index } = task;
      let current = 0;
      const report = (n: number) => {
        total += n - current;
        current = n;
        progress(total / queue.length);
      };
      let resumable = false;
      try {
        await send(
          row,
          report,
          () => {
            result[index] = { ...row, status: "저장 완료", resumable: false };
          },
          () => {
            resumable = true;
          },
        );
        report(1);
      } catch (error) {
        if (result[index]?.status !== "저장 완료")
          result[index] = {
            ...row,
            status: signal.aborted ? "취소" : "실패",
            resumable: resumable && !signal.aborted,
          };
        failures.push(error);
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(3, queue.length) }, (_, i) =>
      worker(i === 0),
    ),
  );
  update(result);
  if (failures.length) throw failures[0];
  if (next < ordinary.length || video < media.length) signal.throwIfAborted();
}
