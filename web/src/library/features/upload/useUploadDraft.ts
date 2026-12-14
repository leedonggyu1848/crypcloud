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
  "folders",
  "data",
  "progress",
  "nav",
  "notify",
  "guard",
  "run",
] as const;
export type UploadContext = Fields<(typeof uploadFields)[number]>;
export type UploadState = UploadContext & ReturnType<typeof useUploadDraft>;
function rows(batch: File[]): UploadRow[] {
  return batch.map((file) => ({ file, secure: true, status: "대기" }));
}
export function useUploadDraft(
  initialFiles: File[],
  notify: UploadContext["notify"],
) {
  const [uploads, setUploads] = useState(() => rows(initialFiles));
  const [protectFolders, setProtectFolders] = useState(false);
  const [stream, enableStream] = useState(useContext(VideoPreferences).copies);
  function start(batch: File[]) {
    notify("");
    if (!batch.some((file) => file.webkitRelativePath))
      setProtectFolders(false);
    setUploads(rows(batch));
  }
  return {
    uploads,
    setUploads,
    protectFolders,
    setProtectFolders,
    stream,
    enableStream,
    start,
  };
}
