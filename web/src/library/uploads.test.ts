import { expect, test, vi } from "vitest";
import { uploadBatch, type UploadRow } from "./uploads";

test("retry only failed and unstarted originals, preserving paths and modes", async () => {
  let rows: UploadRow[] = ["A", "B", "C", "D"].map((name, i) => ({
    file: Object.assign(new File([], name), {
      webkitRelativePath: "dir/" + name,
    }),
    secure: i % 2 === 0,
    status: "대기",
  }));
  const originals: string[] = [];
  let fail = true;
  const run = () =>
    uploadBatch(
      rows,
      new AbortController().signal,
      vi.fn(),
      (next) => {
        rows = next;
      },
      async ({ file, secure }, _report, saved, resumable) => {
        if (file.name === "B" && fail) {
          resumable();
          throw TypeError("offline");
        }
        originals.push(file.webkitRelativePath + " " + secure);
        saved();
        await Promise.resolve();
      },
    );
  await expect(run()).rejects.toThrow("offline");
  expect(rows.map((row) => row.status)).toEqual([
    "저장 완료",
    "실패",
    "저장 완료",
    "대기",
  ]);
  expect(
    rows.filter((row) => row.resumable).map((row) => row.file.name),
  ).toEqual(["B"]);
  fail = false;
  await run();
  expect(originals).toEqual([
    "dir/A true",
    "dir/C true",
    "dir/B false",
    "dir/D false",
  ]);
  expect(
    rows.every((row) => row.status === "저장 완료" && !row.resumable),
  ).toBe(true);
});
