import { selectedPlans } from "./generateCopies";
import type { UploadRow } from "./uploads";
import { Info, Lock, LockOpen } from "lucide-react";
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
  change: (
    patch: Partial<
      Pick<
        UploadRow,
        "includeBase" | "skipCopy" | "heights" | "secure" | "resumable"
      >
    >,
  ) => void;
};
export function ProtectionRow(props: ProtectionProps) {
  const { row, busy, change, offer } = props;
  const { file: f, secure, status, resumable } = row;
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
      <ResumeInfo resumable={resumable} />
      {offer && <CopyDetails {...props} />}
    </div>
  );
}

export function Protection({
  plans,
  uploads,
  setUploads,
  busy,
  stream,
  enableStream,
}: Pick<
  UploadState,
  "uploads" | "setUploads" | "busy" | "stream" | "enableStream"
> & { plans?: Map<File, VideoOptions> }) {
  const offer = (file: File, status: string) =>
    stream && status !== "저장 완료" && isVideo(file);
  const videos = uploads.some(({ file }) => isVideo(file));
  const { extra, total } = estimate(uploads, plans);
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
          change={(patch) =>
            setUploads(
              uploads.map((entry, j) =>
                i === j ? { ...entry, ...patch } : entry,
              ),
            )
          }
        />
      ))}
      {videos && stream && (
        <div className="copy-estimate">
          {plans ? (
            <>
              <span>
                추가 예상 <b>{size(extra)}</b>
              </span>
              <span>
                전체 예상 <b>{size(total)}</b>
              </span>
            </>
          ) : (
            "영상 호환성 확인 중…"
          )}
          <small>{processingHint(uploads)}</small>
        </div>
      )}
      {uploads.some((row) => !row.secure) && (
        <p className="warning">
          서버에서 비암호화 파일의 이름과 내용을 볼 수 있습니다.
        </p>
      )}
    </>
  );
}

function processingHint(uploads: UploadRow[]) {
  const videos = uploads.filter((row) => isVideo(row.file) && !row.skipCopy);
  if (!videos.length) return "원본만 저장합니다.";
  if (videos.every((row) => row.secure))
    return "이 기기에서 사본을 만들고 암호화해 저장합니다.";
  if (videos.every((row) => !row.secure))
    return "서버에 접수된 변환은 탭을 닫아도 계속됩니다.";
  return "암호화 영상은 이 기기에서, 비암호화 영상은 서버에서 변환합니다.";
}

function estimate(uploads: UploadRow[], plans?: Map<File, VideoOptions>) {
  const extra = uploads.reduce((n, row) => {
    const plan = plans?.get(row.file);
    if (!plan || row.status === "저장 완료") return n;
    return selectedPlans(row, plan).reduce(
      (sum, choice) => sum + choice.plan.bytes,
      n,
    );
  }, 0);
  const total =
    extra +
    uploads.reduce(
      (n, row) => n + (row.status === "저장 완료" ? 0 : row.file.size),
      0,
    );
  return { extra, total };
}

function ResumeInfo({ resumable }: { resumable?: boolean }) {
  if (!resumable) return null;
  return (
    <small>
      이 파일은 24시간 내 이 브라우저에서 같은 폴더·파일·보호 방식을 선택하면
      이어서 올릴 수 있습니다.
    </small>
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
          지원되는 영상은 사본 없이 원본으로 재생할 수 있습니다. 사본은 저장
          공간을 추가로 사용합니다. 기기와 코덱에 따라 재생이 안 되면 파일
          정보에서 원본을 다운로드하세요.
        </span>
      </details>
    </div>
  );
}
