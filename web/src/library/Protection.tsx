import { Info, Lock, LockOpen } from "lucide-react";
import type { WorkspaceState } from "./useWorkspace";
import { size } from "./library";
import { isVideo } from "./useVideoPlans";
import type { VideoOptions } from "../media/packageVideo";
import type { Quality } from "../media/renditions";
import type { VideoPlan } from "../media/transcode";

function QualityOptions({
  options,
  heights,
  busy,
  change,
}: {
  options?: VideoOptions;
  heights: Quality[];
  busy: boolean;
  change: (next: Quality[]) => void;
}) {
  if (!options?.qualities.length) return null;
  return (
    <fieldset className="qualities">
      <legend>화질별 변환 · 선택하지 않으면 기본 사본만 생성</legend>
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
  plan,
  selected,
}: {
  plan?: VideoPlan;
  selected: boolean;
}) {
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

export function Protection({
  plans,
  uploads,
  setUploads,
  busy,
  stream,
  enableStream,
}: Pick<
  WorkspaceState,
  "uploads" | "setUploads" | "busy" | "stream" | "enableStream"
> & { plans?: Map<File, VideoOptions> }) {
  const offer = (file: File, status: string) =>
    stream && status !== "저장 완료" && isVideo(file);
  return (
    <>
      {uploads.map(
        ({ file: f, secure, status, resumable, heights = [] }, i) => (
          <div key={i} className="upload-row">
            <span>
              {f.webkitRelativePath || f.name}
              <small>
                {size(f.size)} · {status}
              </small>
              {offer(f, status) && (
                <VideoAdvice
                  plan={plans?.get(f)?.base}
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
                setUploads(
                  uploads.map((row, j) =>
                    j === i
                      ? {
                          ...row,
                          secure: e.target.value === "secure",
                          resumable: false,
                        }
                      : row,
                  ),
                )
              }
            >
              <option value="secure">암호화</option>
              <option value="plain">비암호화</option>
            </select>
            {resumable && (
              <small>
                이 파일은 24시간 내 이 브라우저에서 같은 폴더·파일·보호 방식을
                선택하면 이어서 올릴 수 있습니다.
              </small>
            )}
            {offer(f, status) && (
              <QualityOptions
                options={plans?.get(f)}
                heights={heights}
                busy={busy}
                change={(next) =>
                  setUploads(
                    uploads.map((row, j) =>
                      i === j ? { ...row, heights: next } : row,
                    ),
                  )
                }
              />
            )}
          </div>
        ),
      )}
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
              저장 공간을 추가로 사용합니다. 기기와 코덱에 따라 재생이 안 되면
              파일 정보에서 원본을 다운로드하세요.
            </span>
          </details>
        </div>
      )}
      {stream && (
        <p>
          원본 저장 후 사본을 만듭니다. 변환 시 배터리와 CPU 사용량이 크며 영상
          길이보다 오래 걸릴 수 있습니다. 예상 용량은 달라질 수 있습니다. 진행
          표시 옆 ×로 취소해도 저장한 원본은 유지됩니다.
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
