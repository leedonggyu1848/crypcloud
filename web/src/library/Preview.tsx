import { lazy, Suspense, useState } from "react";
import { FileText, Pencil } from "lucide-react";
import { ActionSlot } from "./ActionSlot";
import { textFormat } from "./textFormat";
import { TextContent } from "./TextContent";
import { TEXT_LIMIT } from "../transfer/restore";
import type { WorkspaceState } from "./useWorkspace";
import type { TextSource } from "./text/encoding";
import type { View } from "./library";
import { filePanel } from "./panels";

const Player = lazy(() => import("../media/Player"));
const TextEditor = lazy(() => import("./text/TextEditor"));

type PreviewState = Pick<
  WorkspaceState,
  | "item"
  | "preview"
  | "enqueue"
  | "guard"
  | "close"
  | "read"
  | "open"
  | "data"
  | "opened"
  | "account"
  | "busy"
>;

function readOnlyReason(source: TextSource, truncated: boolean) {
  return truncated
    ? `원본이 더 길어 앞부분만 표시합니다. ${TEXT_LIMIT.toLocaleString()}바이트까지 편집할 수 있습니다.`
    : source.encoding === "unknown" || source.text.includes("\0")
      ? "지원하지 않는 인코딩이거나 바이너리 데이터가 있어 읽기만 가능합니다."
      : null;
}
function TextPreview({
  state,
  item,
  source,
}: {
  state: PreviewState;
  item: View;
  source: TextSource;
}) {
  const { mime, truncated = false, edit } = state.preview!;
  const format = textFormat(item.display, mime);
  const [visible, reveal] = useState(!source.ambiguous);
  const [editing, start] = useState(!!edit);
  if (!visible)
    return (
      <>
        <p>
          텍스트인지 확인할 수 없습니다. 원본 다운로드를 이용하거나 텍스트로
          열어 보세요.
        </p>
        <button onClick={() => reveal(true)}>텍스트로 열기</button>
      </>
    );
  const reason = readOnlyReason(source, truncated);
  if (editing && !reason && filePanel)
    return (
      <Suspense fallback="편집기 준비 중…">
        <TextEditor
          state={state}
          item={item}
          source={source}
          format={format}
          mime={mime}
        />
      </Suspense>
    );
  return (
    <>
      <div className="flex preview-name">
        <FileText />
        <strong>{item.display}</strong>
        {!reason && filePanel && (
          <button title="편집" onClick={() => start(true)}>
            <Pencil />
          </button>
        )}
      </div>
      {reason && <p>{reason}</p>}
      <TextContent text={source.text} format={format} truncated={truncated} />
    </>
  );
}

export function Preview(state: PreviewState) {
  const { item, preview } = state;
  if (!preview || !item) return null;
  return preview.mime === "stream" ? (
    <Suspense fallback="재생 준비 중…">
      <Player
        key={item.version + (preview.dash ? "/dash" : "/hls")}
        file={item}
        copies={preview.copies!}
        dash={preview.dash}
        download={<ActionSlot name="Original" file={item} />}
      />
    </Suspense>
  ) : preview.source ? (
    <TextPreview
      key={item.revision}
      state={state}
      item={item}
      source={preview.source}
    />
  ) : (
    <img alt={item.display} src={preview.url} />
  );
}
