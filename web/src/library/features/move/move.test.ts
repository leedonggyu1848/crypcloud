import { expect, test, vi } from "vitest";
import { moveSelection } from "./move";
import { moveFiles } from "../../../api/generated/client";
import { ApiError } from "../../../api/http";

vi.mock("../../../api/generated/client", () => ({ moveFiles: vi.fn() }));

test("a lost response keeps unresolved selections without resending committed batches or names", async () => {
  const files = Array.from({ length: 1001 }, (_, i) => ({
    revision: 4,
    name: "private",
    display: "private",
    id: String(i),
  }));
  const move = vi
    .mocked(moveFiles)
    .mockResolvedValueOnce(["2"])
    .mockRejectedValueOnce(new TypeError());
  const failed = await moveSelection(files, "", new AbortController().signal);
  expect(move).toHaveBeenCalledTimes(2);
  expect(move.mock.calls[0]![0]).toHaveLength(500);
  expect(move.mock.calls[0]![0][0]).toEqual({ id: "0", revision: 4 });
  expect([...failed.keys()]).toEqual([
    "2",
    ...files.slice(500).map((f) => f.id),
  ]);
});

test("a deleted destination retains all unresolved files", async () => {
  const files = [
    { id: "a", revision: 1 },
    { id: "b", revision: 2 },
  ];
  vi.mocked(moveFiles).mockRejectedValueOnce(new ApiError(404));
  const signal = new AbortController().signal;
  const failed = await moveSelection(files, "folder", signal);
  expect(moveFiles).toHaveBeenCalledWith(
    files,
    { folderId: "folder" },
    { signal },
  );
  expect([...failed]).toEqual([
    ["a", "대상 폴더 없음"],
    ["b", "대상 폴더 없음"],
  ]);
});
