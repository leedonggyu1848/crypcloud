export type UploadRow = {
  file: File;
  secure: boolean;
  status: "대기" | "저장 완료" | "실패" | "취소";
  resumable?: boolean;
};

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
  concurrency = 3,
) {
  const result = [...rows];
  const queue = rows
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => row.status !== "저장 완료");
  let next = 0,
    total = 0;
  const failures: unknown[] = [];
  const worker = async () => {
    while (next < queue.length && !failures.length && !signal.aborted) {
      const { row, index } = queue[next++]!;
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
    Array.from({ length: Math.min(concurrency, queue.length) }, worker),
  );
  update(result);
  if (failures.length) throw failures[0];
  if (next < queue.length) signal.throwIfAborted();
}
