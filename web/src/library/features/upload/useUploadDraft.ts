import { useContext, useState } from "react";
import { VideoPreferences } from "../../../media/preferences";

import type { UploadRow } from "./uploads";
import type { Fields } from "../../featureProps";
export const uploadFields = [
  "initialFiles",
  "requestKeys",
  "resumePanel",
  "item",
  "opened",
  "busy",
  "folder",
  "path",
  "folders",
  "data",
  "enqueue",
  "close",
  "notify",
  "guard",
] as const;
export type UploadContext = Fields<(typeof uploadFields)[number]>;
export type UploadState = UploadContext & ReturnType<typeof useUploadDraft>;
function rows(batch: File[]): UploadRow[] {
  return batch.map((file) => ({ file, secure: true, status: "대기" }));
}
function draft(uploads: UploadRow[], protectFolders: boolean) {
  return {
    uploads,
    protectFolders:
      protectFolders && uploads.some(({ file }) => file.webkitRelativePath),
  };
}
export function useUploadDraft(
  initialFiles: File[],
  notify: UploadContext["notify"],
) {
  const [selection, setSelection] = useState(() =>
    draft(rows(initialFiles), false),
  );
  const [stream, enableStream] = useState(useContext(VideoPreferences).copies);
  function setProtectFolders(enabled: boolean) {
    setSelection((current) => draft(current.uploads, enabled));
  }
  function setUploads(update: (current: UploadRow[]) => UploadRow[]) {
    setSelection(({ uploads, protectFolders }) =>
      draft(update(uploads), protectFolders),
    );
  }
  function start(batch: File[]) {
    notify("");
    setUploads(() => rows(batch));
  }
  function append(batch: File[]) {
    notify("");
    setUploads((current) => [...current, ...rows(batch)]);
  }
  function remove(index: number) {
    notify("");
    setUploads((current) => current.filter((_, i) => i !== index));
  }
  return {
    ...selection,
    setUploads,
    setProtectFolders,
    stream,
    enableStream,
    start,
    append,
    remove,
  };
}
