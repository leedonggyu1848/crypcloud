import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { moveFiles } from "../../../api/generated/client";
import { ApiError } from "../../../api/http";
import { makeFile, makeFolder } from "../../menuFixture";
import { fileKey, folderKey } from "../../selection";
import { moveSelection } from "./move";
import { moveSelectionInfo, openMoveFileDialog } from "./moveAction";
import { MovePanel } from "./MovePanel";
import { panelId } from "./panel";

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

test("moveSelectionInfo and openMoveFileDialog reuse shared selection visibility", () => {
  const f1 = makeFile("a", { version: "v2", revision: 4 });
  const f2 = makeFile("b", { version: "v3", revision: 5 });
  const dir = makeFolder("d1");
  expect(
    moveSelectionInfo({
      items: [f1, f2],
      selected: new Set([fileKey(f1), fileKey(f2)]),
      busy: false,
    }),
  ).toEqual({ count: 2, hidden: 0, disabled: false });
  expect(
    moveSelectionInfo({
      items: [f1],
      selected: new Set([fileKey(f1), folderKey(dir)]),
      busy: false,
    }),
  ).toEqual({ count: 1, hidden: 1, disabled: true });
  expect(
    moveSelectionInfo({
      items: [f1],
      selected: new Set([fileKey(f1)]),
      busy: true,
    }),
  ).toEqual({ count: 1, hidden: 0, disabled: true });

  const mark = vi.fn();
  const show = vi.fn();
  openMoveFileDialog(f1, { busy: false, trash: false, mark, show });
  expect(mark).toHaveBeenCalledWith(new Set([fileKey(f1)]));
  expect(show).toHaveBeenCalledWith(panelId);

  mark.mockClear();
  show.mockClear();
  openMoveFileDialog(f1, { busy: false, trash: true, mark, show });
  expect(mark).not.toHaveBeenCalled();
  expect(show).not.toHaveBeenCalled();

  const html = renderToStaticMarkup(
    createElement(MovePanel, {
      items: [f1, f2],
      selected: new Set([fileKey(f1), fileKey(f2), "hidden"]),
      folders: [dir],
      path: (id) => id ?? "내 저장소",
      run: vi.fn(),
      mark,
      toggle: vi.fn(),
      busy: false,
      close: vi.fn(),
    }),
  );
  expect(html).toContain("2개 이동");
});
