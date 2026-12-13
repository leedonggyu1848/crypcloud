import { Info, Lock, LockOpen } from "lucide-react";
import type { WorkspaceState } from "./useWorkspace";
import { size } from "./library";
import { isVideo } from "./useVideoPlans";
import type { VideoPlan } from "../media/transcode";

function VideoAdvice({ plan }: { plan?: VideoPlan }) {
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
> & { plans?: Map<File, VideoPlan> }) {
  return (
    <>
      {" "}
      {uploads.map(({ file: f, secure, status, resumable }, i) => (
        <label key={i} className="upload-row">
          <span>
            {f.webkitRelativePath || f.name}
            <small>
              {size(f.size)} · {status}
            </small>
            {stream && isVideo(f) && status !== "저장 완료" && (
              <VideoAdvice plan={plans?.get(f)} />
            )}
          </span>
          {secure ? <Lock /> : <LockOpen />}
          <select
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
        </label>
      ))}
      {uploads.some(({ file: f }) => isVideo(f)) && (
        <div className="flex">
          <label className="stream">
            MP4 재생용 사본
            <input
              type="checkbox"
              role="switch"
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
            저장 공간을 추가로 사용합니다.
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
