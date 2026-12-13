import { useState } from "react";
import type { UploadRow } from "./uploads";
export function useUploadDraft() {
  const [uploads, setUploads] = useState<UploadRow[]>([]);
  const [protectFolders, setProtectFolders] = useState(false);
  const [stream, enableStream] = useState(false);
  function reset() {
    enableStream(false);
    setProtectFolders(false);

    setUploads([]);
  }
  function prepare(batch: File[]) {
    if (!batch.some((file) => file.webkitRelativePath))
      setProtectFolders(false);
    setUploads(batch.map((file) => ({ file, secure: true, status: "대기" })));
  }

  return {
    uploads,
    setUploads,
    protectFolders,
    setProtectFolders,
    stream,
    enableStream,
    prepare,
    reset,
  };
}
