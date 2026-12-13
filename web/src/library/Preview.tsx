import { lazy, Suspense, useCallback, useState } from "react";
import { ActionSlot } from "./ActionSlot";

import type { WorkspaceState } from "./useWorkspace";
import Video from "../media/Video";
const Player = lazy(() => import("../media/Player"));

function TextPreview({
  text,
  truncated,
}: {
  text: string;
  truncated?: boolean;
}) {
  return (
    <>
      {truncated && <p>원본이 더 길어 앞부분만 표시합니다.</p>}
      <pre>{text}</pre>
    </>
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
        <ActionSlot name="Original" file={item} state={state} />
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
          download={<ActionSlot name="Original" file={item} state={state} />}
        />
      </Suspense>
    ) : preview.text != null ? (
      <TextPreview text={preview.text} truncated={preview.truncated} />
    ) : preview.mime.startsWith("video/") ? (
      <Video key={preview.url} source={preview.url!} onFailure={onFailure} />
    ) : (
      <img alt={item?.display} src={preview.url} />
    ))
  );
}
