import { expect, vi, test } from "vitest";
import {
  downloadFiles,
  downloadPanelId,
  readDownloads,
  type DownloadState,
} from "./download";
import type { View } from "../../library";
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
