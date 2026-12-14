import { restore } from "../../../transfer/restore";
import type { Fields } from "../../featureProps";
import type { View } from "../../library";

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
  void state.read(
    async (signal) => {
      for (const [index, file] of files.entries()) {
        signal.throwIfAborted();
        await restore(
          { ...file, name: file.display },
          signal,
          (part) => state.progress((index + part) / files.length),
        );
      }
    },
    false,
    files,
  );
}

export function downloadFile(file: View, state: DownloadState) {
  downloadFiles([file], state);
}
