import { isVideoItem } from "../../usePreview";
import {
  restore,
  BLOB_LIMIT,
  canStreamSave,
  largeFileHelp,
} from "../../../transfer/restore";
import { Download } from "lucide-react";
import type { FileAction } from "../../ActionSlot";

export function Tools(props: FileAction) {
  const { busy } = props.state;
  return (
    <button title="다운로드" disabled={busy} onClick={() => save(props)}>
      <Download />
    </button>
  );
}

function save({ file, state: { needsKey, show, read, progress } }: FileAction) {
  if (needsKey(file)) {
    show("keys");
    return;
  }
  void read(
    (signal) => restore({ ...file, name: file.display }, signal, progress),
    false,
    [file],
  );
}
export function Row(props: FileAction) {
  return (
    <button
      title="다운로드"
      className="download"
      disabled={props.state.busy}
      onClick={() => save(props)}
    >
      <Download />
    </button>
  );
}
function needsStreamingBrowser(bytes: number) {
  return bytes > BLOB_LIMIT && !canStreamSave();
}

export function Help({ file }: FileAction) {
  const video = isVideoItem(file);
  const bytes = file.size;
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
export function Original({ file: item, state }: FileAction) {
  const { busy } = state;
  if (needsStreamingBrowser(item.size)) return <small>{largeFileHelp}</small>;
  return (
    <button disabled={busy} onClick={() => save({ file: item, state })}>
      <Download />
      원본 다운로드
    </button>
  );
}
