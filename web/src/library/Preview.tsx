import { lazy, Suspense } from "react";
import Video from "../media/Video";
import type { WorkspaceState } from "./useWorkspace";
const Player = lazy(() => import("../media/Player"));

export function Preview({ panel, item, preview }: WorkspaceState) {
  return (
    panel === "원본 열기" &&
    preview &&
    (preview.mime === "stream" && item ? (
      <Suspense fallback="재생 준비 중…">
        <Player
          key={item.version + (preview.dash ? "/dash" : "/hls")}
          file={item}
          copies={preview.copies!}
          dash={preview.dash}
        />
      </Suspense>
    ) : preview.text != null ? (
      <>
        {preview.truncated && <p>원본이 더 길어 앞부분만 표시합니다.</p>}
        <pre>{preview.text}</pre>
      </>
    ) : preview.mime.startsWith("video/") ? (
      <Video key={preview.url} source={preview.url!} />
    ) : (
      <img alt={item?.display} src={preview.url} />
    ))
  );
}
