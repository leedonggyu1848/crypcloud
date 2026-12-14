import { selectedPlans } from "./generateCopies";
import type { UploadRow } from "./uploads";
import { Info, Lock, LockOpen } from "lucide-react";
import type { UploadState } from "./useUploadDraft";
import { size } from "../../library";
import { isVideo } from "./useVideoPlans";
import type { VideoOptions } from "../../../media/packageVideo";
import type { Quality } from "../../../media/renditions";
import type { VideoPlan } from "../../../media/transcode";

function QualityOptions({
  includeBase,
  toggleBase,
  options,
  heights,
  busy,
  change,
}: {
  options?: VideoOptions;
  includeBase?: boolean;
  toggleBase: (value: boolean) => void;
  heights: Quality[];
  busy: boolean;
  change: (next: Quality[]) => void;
}) {
  if (!options?.qualities.length) return null;
  return (
    <fieldset className="qualities">
      <legend>화질별 변환 · 선택하지 않으면 기본 사본만 생성</legend>
      {heights.length > 0 && !options.base.problem && (
        <label>
          <input
            type="checkbox"
            checked={!!includeBase}
            disabled={busy}
            onChange={(e) => toggleBase(e.target.checked)}
          />
          {options.base.profile ? "호환 MP4" : "기본 MP4"}도 생성 · 예상{" "}
          {size(options.base.bytes)}
        </label>
      )}
      {options.qualities.map(({ height, plan }) => (
        <label key={height}>
          <input
            type="checkbox"
            disabled={busy || !!plan.problem}
            checked={heights.includes(height)}
            onChange={(e) =>
              change(
                e.target.checked
                  ? [...heights, height]
                  : heights.filter((v) => v !== height),
              )
            }
          />
          최대 {height}p ·{" "}
          {plan.problem ? "변환 불가" : "예상 " + size(plan.bytes)}
        </label>
      ))}
    </fieldset>
  );
}

function VideoAdvice({
  secure,
  plan,
  selected,
}: {
  plan?: VideoPlan;
  secure: boolean;
  selected: boolean;
}) {
  if (!secure && plan && !plan.problem)
    return (
      <small>
        서버 인코딩 · {!plan.audio && "무음 · "}H.264{plan.audio ? "/AAC" : ""}{" "}
        · 30fps {!selected && "· 추가 예상 " + size(plan.bytes)}
      </small>
    );
  return localAdvice(plan, selected);
}
function localAdvice(plan: VideoPlan | undefined, selected: boolean) {
  if (selected)
    return (
      <small>
        선택한 화질로 변환 · H.264{plan?.audio ? "/AAC" : ""} · 30fps
      </small>
    );
  if (!plan) return <small>호환성 확인 중…</small>;
  return (
    <small>
      {plan.codecs}{" "}
      {plan.duration > 0 && "· " + Math.ceil(plan.duration) + "초"} ·{" "}
      {plan.problem ? (
        plan.problem + " 원본만 저장합니다."
      ) : (
        <>
          {plan.profile
            ? "MP4 호환을 위해 이 기기에서 H.264" +
              (!plan.audio ? "" : "/AAC") +
              " 변환 (최대 720p, 30fps)"
            : "호환 MP4 · 재인코딩 없음"}{" "}
          · 추가 예상 {size(plan.bytes)}
        </>
      )}
    </small>
  );
}

type ProtectionProps = {
  row: UploadRow;
  busy: boolean;
  options?: VideoOptions;
  offer: boolean;
  change: (
    patch: Partial<
      Pick<
        UploadRow,
        "includeBase" | "skipCopy" | "heights" | "secure" | "resumable"
      >
    >,
  ) => void;
};
export function ProtectionRow({
  row,
  busy,
  options,
  offer,
  change,
}: ProtectionProps) {
  const {
    file: f,
    secure,
    status,
    resumable,
    skipCopy,
    includeBase,
    heights = [],
  } = row;
  const enabled = offer && !skipCopy;
  return (
    <div className="upload-row">
      <span>
        {offer && (
          <label>
            <input
              type="checkbox"
              disabled={busy}
              checked={!skipCopy}
              onChange={(e) => change({ skipCopy: !e.target.checked })}
            />{" "}
            이 영상 사본 생성
          </label>
        )}
        {displayName(f)}
        <small>
          {size(f.size)} · {status}
        </small>
        {enabled && (
          <VideoAdvice
            secure={secure}
            plan={options?.base}
            selected={!!heights.length}
          />
        )}
      </span>
      {secure ? <Lock /> : <LockOpen />}
      <select
        aria-label={f.name + " 보호 방식"}
        disabled={busy || status === "저장 완료"}
        value={secure ? "secure" : "plain"}
        onChange={(e) =>
          change({ secure: e.target.value === "secure", resumable: false })
        }
      >
        <option value="secure">암호화</option>
        <option value="plain">비암호화</option>
      </select>
      <ResumeInfo resumable={resumable} />
      {enabled && (
        <QualityOptions
          options={options}
          includeBase={includeBase}
          toggleBase={(checked) => change({ includeBase: checked })}
          heights={heights}
          busy={busy}
          change={(next) => change({ heights: next })}
        />
      )}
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
  const { extra, total } = estimate(uploads, plans);
  return (
    <>
      {uploads.map((row, i) => (
        <ProtectionRow
          key={i}
          row={row}
          busy={busy}
          options={plans?.get(row.file)}
          offer={offer(row.file, row.status)}
          change={(patch) =>
            setUploads(
              uploads.map((entry, j) =>
                i === j ? { ...entry, ...patch } : entry,
              ),
            )
          }
        />
      ))}
      {uploads.some(({ file: f }) => isVideo(f)) && (
        <div className="flex">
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
      )}
      {stream && (
        <p>
          {plans && (
            <>
              추가 예상 {size(extra)} · 전체 예상 {size(total)}.{" "}
            </>
          )}
          원본 저장 후 비암호화 영상은 서버에서, 암호화 영상은 이 기기에서
          변환합니다. 서버에 접수된 작업은 브라우저를 닫아도 계속됩니다. 예상
          용량은 달라질 수 있습니다. 진행 표시 옆 ×로 취소해도 저장한 원본은
          유지됩니다.
        </p>
      )}
      {uploads.some((row) => !row.secure) && (
        <p className="warning">
          서버에서 비암호화 파일의 이름과 내용을 볼 수 있습니다.
        </p>
      )}
    </>
  );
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
