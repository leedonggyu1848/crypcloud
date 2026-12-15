import {
  BLOB_LIMIT,
  canStreamSave,
  largeFileHelp,
} from "../../../transfer/restore";
import { Download } from "lucide-react";
import { fileAction, type FileAction } from "../../featureProps";
import { entryNameId } from "../../library";
import { downloadFields, downloadFile } from "./download";
type DownloadProps = FileAction<(typeof downloadFields)[number]>;

export const Tools = fileAction(
  downloadFields,
  function Tools({ file, state }: DownloadProps) {
    const { busy } = state;
    return (
      <button
        title="다운로드"
        disabled={busy}
        onClick={() => downloadFile(file, state)}
      >
        <Download />
      </button>
    );
  },
);

export const Row = fileAction(
  downloadFields,
  function Row({ file, state }: DownloadProps) {
    return (
      <button
        title="다운로드"
        className="download"
        aria-describedby={entryNameId(file)}
        disabled={state.busy}
        onClick={() => downloadFile(file, state)}
      >
        <Download />
      </button>
    );
  },
);
function needsStreamingBrowser(bytes: number) {
  return bytes > BLOB_LIMIT && !canStreamSave();
}

export const Help = fileAction([], function Help({ file }) {
  if (!needsStreamingBrowser(file.size)) return null;
  return <small>{largeFileHelp}</small>;
});

export const Original = fileAction(
  downloadFields,
  function Original({ file: item, state }: DownloadProps) {
    const { busy } = state;
    if (needsStreamingBrowser(item.size)) return <small>{largeFileHelp}</small>;
    return (
      <button disabled={busy} onClick={() => downloadFile(item, state)}>
        <Download />
        원본 다운로드
      </button>
    );
  },
);
