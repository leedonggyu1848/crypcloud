import { canStreamSave, restore } from "../../../transfer/restore";
import type { Fields } from "../../featureProps";
import type { View } from "../../library";

export const downloadPanelId = "feature:download";
export const downloadFields = [
  "busy",
  "needsKey",
  "show",
  "read",
  "progress",
] as const;

export type DownloadState = Fields<(typeof downloadFields)[number]>;

export function downloadFiles(files: View[], state: DownloadState) {
  if (state.busy || !files.length) return;
  if (files.some((file) => state.needsKey(file))) {
    state.show("keys");
    return;
  }
  if (files.length > 1 && canStreamSave()) {
    state.show(downloadPanelId);
    return;
  }
  readDownloads(files, state);
}

export function readDownloads(
  files: View[],
  state: DownloadState,
  advance?: () => void,
) {
  void state.read(
    async (signal) => {
      for (const [index, file] of files.entries()) {
        signal.throwIfAborted();
        await restore({ ...file, name: file.display }, signal, (part) =>
          state.progress((index + part) / files.length),
        );
      }
      advance?.();
    },
    !!advance,
    files,
  );
}

export function downloadFile(file: View, state: DownloadState) {
  downloadFiles([file], state);
}
