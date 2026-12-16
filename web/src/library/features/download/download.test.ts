import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, vi, test } from "vitest";
import {
  downloadFiles,
  downloadPanelId,
  readDownloads,
  type DownloadState,
} from "./download";
import { DownloadPanel } from "./DownloadPanel";
import downloadMenu from "./menu";
import type { View } from "../../library";
import { createHarness, makeFile, makeFolder } from "../../menuFixture";
import { fileKey, folderKey } from "../../selection";
import { restore } from "../../../transfer/restore";

vi.mock("../../../transfer/restore", () => ({
  canStreamSave: () => true,
  restore: vi.fn(),
}));
test("native pickers never start a second save without user input", async () => {
  const state: DownloadState = {
    busy: false,
    needsKey: () => false,
    read: vi.fn(),
    show: vi.fn(),
    progress: vi.fn(),
  };
  const file: View = {
    id: "a",
    revision: 1,
    display: "note.txt",
    name: "note.txt",
    version: "v",
    folderId: null,
    mode: "PLAIN",
    mime: "text/plain",
    size: 1,
    thumbnail: false,
    modified: "",
    trashed: null,
    playback: null,
    favorite: false,
  };
  downloadFiles([file, { ...file, id: "b" }], state);
  expect(state.show).toHaveBeenCalledWith(downloadPanelId);
  expect(state.read).not.toHaveBeenCalled();
  const next = vi.fn();
  readDownloads([file], state, next);
  const [job, keep, targets] = vi.mocked(state.read).mock.calls[0]!;
  expect(keep).toBe(true);
  expect(targets).toEqual([file]);
  const signal = new AbortController().signal;
  vi.mocked(restore).mockRejectedValueOnce(
    new DOMException("cancelled", "AbortError"),
  );
  await expect(job(signal)).rejects.toThrow("cancelled");
  expect(next).not.toHaveBeenCalled();
  await job(signal);
  expect(next).toHaveBeenCalledOnce();
  expect(restore).toHaveBeenCalledTimes(2);
});

test("download menu and panel share visible selection and hidden checks", async () => {
  const f1 = makeFile("a", { version: "v5", revision: 6 });
  const f2 = makeFile("b", { version: "v6", revision: 7 });
  const dir = makeFolder("d1");
  const visible = createHarness({
    items: [f1, f2],
    selected: new Set([fileKey(f1), fileKey(f2)]),
  });
  const menuItems = downloadMenu.build(
    { kind: "selection", files: [f1, f2], folders: [] },
    visible.pub,
  );
  expect(menuItems).toHaveLength(1);
  expect(menuItems[0]?.disabled).toBe(false);
  await menuItems[0]?.run();
  expect(visible.spies.show).toHaveBeenCalledWith(downloadPanelId);

  const hidden = createHarness({
    items: [f1],
    selected: new Set([fileKey(f1), folderKey(dir)]),
  });
  const hiddenItems = downloadMenu.build(
    { kind: "selection", files: [f1], folders: [] },
    hidden.pub,
  );
  expect(hiddenItems[0]?.disabled).toBe(true);

  const trashed = createHarness({
    trash: true,
    items: [f1],
    selected: new Set([fileKey(f1)]),
  });
  expect(
    downloadMenu.build(
      { kind: "selection", files: [f1], folders: [] },
      trashed.pub,
    ),
  ).toEqual([]);

  const html = renderToStaticMarkup(
    createElement(DownloadPanel, {
      busy: false,
      needsKey: () => false,
      show: vi.fn(),
      read: vi.fn(),
      progress: vi.fn(),
      items: [f1, f2],
      selected: new Set([fileKey(f1), fileKey(f2), "hidden"]),
    }),
  );
  expect(html).toContain("(1/2)");
  expect(html).toContain(f1.display);
});
