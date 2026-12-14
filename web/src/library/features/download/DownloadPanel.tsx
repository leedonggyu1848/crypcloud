import { useState } from "react";
import type { Fields } from "../../featureProps";
import { readDownloads, type DownloadState } from "./download";

// Each native save picker needs a fresh user gesture. Advance only after
// the stream has closed, so cancellation or a failed write can be retried.
export function DownloadPanel(
  state: DownloadState & Fields<"items" | "selected">,
) {
  const [files] = useState(() =>
    state.items.filter((file) => state.selected.has(file.id)),
  );
  const [index, setIndex] = useState(0);
  const file = files[index];
  if (!file || state.needsKey(file))
    return <p role="alert">목록에서 파일을 다시 선택하세요.</p>;
  const advance =
    index + 1 < files.length ? () => setIndex(index + 1) : undefined;
  return (
    <>
      <p>
        파일마다 저장 위치를 선택하세요. ({index + 1}/{files.length})
      </p>
      <strong>{file.display}</strong>
      <button
        className="primary"
        disabled={state.busy}
        onClick={() => readDownloads([file], state, advance)}
      >
        이 파일 다운로드
      </button>
    </>
  );
}
