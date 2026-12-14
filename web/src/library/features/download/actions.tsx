import { isVideoItem } from "../../usePreview";
import {
  restore,
  BLOB_LIMIT,
  canStreamSave,
  largeFileHelp,
} from "../../../transfer/restore";
import { Download } from "lucide-react";
import { fileAction, type FileAction } from "../../featureProps";
const downloadFields = [
  "busy",
  "needsKey",
  "show",
  "read",
  "progress",
] as const;
type DownloadProps = FileAction<(typeof downloadFields)[number]>;

export const Tools = fileAction(
  downloadFields,
  function Tools(props: DownloadProps) {
    const { busy } = props.state;
    return (
      <button title="다운로드" disabled={busy} onClick={() => save(props)}>
        <Download />
      </button>
    );
  },
);

function save({
  file,
  state: { needsKey, show, read, progress },
}: DownloadProps) {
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
export const Row = fileAction(
  downloadFields,
  function Row(props: DownloadProps) {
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
  },
);
function needsStreamingBrowser(bytes: number) {
  return bytes > BLOB_LIMIT && !canStreamSave();
}

export const Help = fileAction([], function Help({ file }) {
  const video = isVideoItem(file);
  const bytes = file.size;
  if (needsStreamingBrowser(bytes))
    return (
      <small>
        {video && "원본 재생에는 용량 제한이 없습니다. "}
        {largeFileHelp}
      </small>
    );
  if (!video && canStreamSave()) return null;
  return (
    <small>
      {video && "재생이 안 되면 다운로드 버튼으로 원본을 저장하세요. "}
      {canStreamSave()
        ? "저장 위치를 선택하면 원본을 조각별로 저장합니다."
        : "메모리 저장은 최대 128 MiB입니다. 여유 메모리가 적으면 더 작은 파일을 권장합니다."}
    </small>
  );
});
export const Original = fileAction(
  downloadFields,
  function Original({ file: item, state }: DownloadProps) {
    const { busy } = state;
    if (needsStreamingBrowser(item.size)) return <small>{largeFileHelp}</small>;
    return (
      <button disabled={busy} onClick={() => save({ file: item, state })}>
        <Download />
        원본 다운로드
      </button>
    );
  },
);
