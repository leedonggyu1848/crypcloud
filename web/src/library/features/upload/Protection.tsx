import { selectedPlans } from "./generateCopies";
import type { UploadRow } from "./uploads";
import { Info, Lock, LockOpen, X } from "lucide-react";
import type { UploadState } from "./useUploadDraft";
import { size } from "../../library";
import { isVideo } from "./useVideoPlans";
import type { VideoOptions } from "../../../media/packageVideo";
import { CopyDetails } from "./CopyDetails";

export type ProtectionProps = {
  row: UploadRow;
  busy: boolean;
  options?: VideoOptions;
  offer: boolean;
  multiple?: boolean;
  remove?: () => void;
  change: (
    patch: Partial<
      Pick<
        UploadRow,
        "includeBase" | "skipCopy" | "heights" | "secure" | "resumable"
      >
    >,
  ) => void;
};
function ProtectionRow(props: ProtectionProps) {
  const { row, busy, change, offer } = props;
  const { file: f, secure, status } = row;
  return (
    <div className="upload-row">
      <span>
        {displayName(f)}
        <small>
          {size(f.size)} · {status}
        </small>
      </span>
      {secure ? <Lock /> : <LockOpen />}
      <select
        aria-label={f.name + " 보호 방식"}
        disabled={busy || status === "저장 완료"}
        value={secure ? "secure" : "plain"}
        onChange={(e) =>
          change({
            secure: e.target.value === "secure",
            resumable: false,
            heights: [],
            includeBase: false,
          })
        }
      >
        <option value="secure">암호화</option>
        <option value="plain">비암호화</option>
      </select>
      {props.remove && (
        <button
          title="목록에서 제외"
          aria-label={displayName(f) + " 목록에서 제외"}
          disabled={busy}
          onClick={props.remove}
        >
          <X />
        </button>
      )}
      {offer && <CopyDetails {...props} />}
    </div>
  );
}

export function Protection({
  plans,
  uploads,
  setUploads,
  remove,
  busy,
  stream,
  enableStream,
}: Pick<
  UploadState,
  "uploads" | "setUploads" | "remove" | "busy" | "stream" | "enableStream"
> & { plans?: Map<File, VideoOptions> }) {
  const offer = (file: File, status: string) =>
    stream && status !== "저장 완료" && isVideo(file);
  const videos = uploads.some(({ file }) => isVideo(file));
  const extra = estimate(uploads, plans);
  return (
    <>
      {videos && (
        <CopySwitch busy={busy} stream={stream} enableStream={enableStream} />
      )}
      {uploads.map((row, i) => (
        <ProtectionRow
          key={i}
          row={row}
          busy={busy}
          options={plans?.get(row.file)}
          offer={offer(row.file, row.status)}
          multiple={uploads.length > 1}
          remove={() => remove(i)}
          change={(patch) =>
            setUploads((current) =>
              current.map((entry, j) =>
                i === j ? { ...entry, ...patch } : entry,
              ),
            )
          }
        />
      ))}
      {videos && stream && (
        <div className="copy-estimate">
          {plans ? (
            <span>
              사본 추가 예상 <b>{size(extra)}</b>
            </span>
          ) : (
            "영상 확인 중…"
          )}
        </div>
      )}
    </>
  );
}

function estimate(uploads: UploadRow[], plans?: Map<File, VideoOptions>) {
  return uploads.reduce((n, row) => {
    const plan = plans?.get(row.file);
    if (!plan || row.status === "저장 완료") return n;
    return selectedPlans(row, plan).reduce(
      (sum, choice) => sum + choice.plan.bytes,
      n,
    );
  }, 0);
}

export function UploadResult({ row }: { row: UploadRow }) {
  const { file, status, secure, resumable } = row;
  return (
    <li className="upload-row">
      {displayName(file)}
      <small>
        <span className={status === "실패" ? "danger" : undefined}>
          {status}
        </span>
        {" · "}
        {secure ? "암호화" : "비암호화"} · {size(file.size)}
      </small>
      {resumable && <small>다시 올리면 이어서 전송됩니다.</small>}
    </li>
  );
}

function displayName(file: File) {
  return file.webkitRelativePath || file.name;
}

function CopySwitch({
  busy,
  stream,
  enableStream,
}: Pick<UploadState, "busy" | "stream" | "enableStream">) {
  return (
    <div className="copy-switch">
      <label className="stream">
        MP4 재생용 사본
        <input
          type="checkbox"
          role="switch"
          aria-describedby="copy-help"
          aria-checked={stream}
          checked={stream}
          disabled={busy}
          onChange={(e) => enableStream(e.target.checked)}
        />
      </label>
      <details>
        <summary aria-label="사본 저장 안내">
          <Info />
        </summary>
        <span id="copy-help">
          원본이 재생되지 않는 기기용 사본입니다. 저장 공간을 추가로 사용합니다.
        </span>
      </details>
    </div>
  );
}
