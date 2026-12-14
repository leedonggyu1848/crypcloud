import { lazy, Suspense } from "react";
import { ActionSlot } from "./ActionSlot";

import type { WorkspaceState } from "./useWorkspace";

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

export function Preview(state: Pick<WorkspaceState, "item" | "preview">) {
  const { item, preview } = state;
  return (
    preview &&
    (preview.mime === "stream" && item ? (
      <Suspense fallback="재생 준비 중…">
        <Player
          key={item.version + (preview.dash ? "/dash" : "/hls")}
          file={item}
          copies={preview.copies!}
          dash={preview.dash}
          download={<ActionSlot name="Original" file={item} />}
        />
      </Suspense>
    ) : preview.text != null ? (
      <TextPreview text={preview.text} truncated={preview.truncated} />
    ) : (
      <img alt={item?.display} src={preview.url} />
    ))
  );
}
