import { lazy, Suspense, useCallback, useState } from "react";
import { Download } from "lucide-react";
import { BLOB_LIMIT, canStreamSave, largeFileHelp } from "../transfer/restore";
import type { WorkspaceState } from "./useWorkspace";
import Video from "../media/Video";
const Player = lazy(() => import("../media/Player"));

function needsStreamingBrowser(bytes: number) {
  return bytes > BLOB_LIMIT && !canStreamSave();
}

export function SaveHelp({ video, bytes }: { video: boolean; bytes: number }) {
  if (needsStreamingBrowser(bytes)) return <small>{largeFileHelp}</small>;
  if (!video && canStreamSave()) return null;
  return (
    <small>
      {video && "재생이 안 되면 다운로드 버튼으로 원본을 저장하세요. "}
      {canStreamSave()
        ? "저장 위치를 선택하면 원본을 조각별로 저장합니다."
        : "메모리 저장은 최대 128 MiB입니다. 여유 메모리가 적으면 더 작은 파일을 권장합니다."}
    </small>
  );
}
function OriginalDownload({ item, busy, save }: WorkspaceState) {
  if (!item) return null;
  if (needsStreamingBrowser(item.size)) return <small>{largeFileHelp}</small>;
  return (
    <button disabled={busy} onClick={() => save(item)}>
      <Download />
      원본 다운로드
    </button>
  );
}

export function Preview(state: WorkspaceState) {
  const { item, preview } = state;
  const [failed, setFailed] = useState(false);
  const onFailure = useCallback(() => setFailed(true), []);
  if (failed && item)
    return (
      <>
        <p role="alert">
          영상을 재생할 수 없습니다. 원본을 저장해 다른 플레이어로 열어 보세요.
        </p>
        <OriginalDownload {...state} />
      </>
    );
  return (
    preview &&
    (preview.mime === "stream" && item ? (
      <Suspense fallback="재생 준비 중…">
        <Player
          key={item.version + (preview.dash ? "/dash" : "/hls")}
          file={item}
          copies={preview.copies!}
          dash={preview.dash}
          download={<OriginalDownload {...state} />}
        />
      </Suspense>
    ) : preview.text != null ? (
      <>
        {preview.truncated && <p>원본이 더 길어 앞부분만 표시합니다.</p>}
        <pre>{preview.text}</pre>
      </>
    ) : preview.mime.startsWith("video/") ? (
      <Video key={preview.url} source={preview.url!} onFailure={onFailure} />
    ) : (
      <img alt={item?.display} src={preview.url} />
    ))
  );
}
