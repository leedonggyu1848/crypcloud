import { Upload, Replace } from "lucide-react";
import { fileAction, headerAction } from "../../featureProps";
export const Toolbar = headerAction(
  ["busy", "data", "openFiles", "trash"],
  function Toolbar({ state: { busy, data, openFiles, trash } }) {
    if (trash) return null;
    return (
      <button
        className="primary upload"
        disabled={busy || !data}
        onClick={() => openFiles([])}
      >
        <Upload />
        업로드
      </button>
    );
  },
);
export const More = fileAction(
  ["busy", "openFiles"],
  function ReplaceOriginal({ file, state }) {
    return (
      <button disabled={state.busy} onClick={() => state.openFiles([], file)}>
        <Replace />
        원본 교체
      </button>
    );
  },
);
