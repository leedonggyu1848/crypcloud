import { reason } from "../../../media/copyActivity";
import type { ProtectionProps } from "./Protection";
import { size } from "../../library";
import type { VideoOptions } from "../../../media/packageVideo";
import type { Quality } from "../../../media/renditions";
import type { VideoPlan } from "../../../media/transcode";

export function CopyDetails({
  row,
  options,
  change,
  busy,
  multiple,
}: ProtectionProps) {
  const { secure, skipCopy, includeBase, heights = [] } = row;
  return (
    <>
      <div className="copy-details">
        {multiple && (
          <label>
            <input
              type="checkbox"
              disabled={busy}
              checked={!skipCopy}
              onChange={(e) => change({ skipCopy: !e.target.checked })}
            />{" "}
            이 영상에 추가 화질 적용
          </label>
        )}
        {!skipCopy && (
          <VideoAdvice
            secure={secure}
            plan={options?.base}
            selected={!!heights.length}
          />
        )}
      </div>
      {!skipCopy && (
        <QualityOptions
          options={options}
          includeBase={includeBase}
          toggleBase={(checked) => change({ includeBase: checked })}
          heights={heights}
          busy={busy}
          change={(next) => change({ heights: next })}
        />
      )}
    </>
  );
}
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
      <legend>화질 선택</legend>
      {!heights.length && !options.base.problem && (
        <small>선택하지 않으면 기본 MP4만 생성합니다.</small>
      )}
      {heights.length > 0 && !options.base.problem && (
        <label>
          <input
            type="checkbox"
            checked={!!includeBase}
            disabled={busy}
            onChange={(e) => toggleBase(e.target.checked)}
          />
          <span>{options.base.profile ? "호환 MP4" : "기본 MP4"}도 생성</span>
          <small>예상 {size(options.base.bytes)}</small>
        </label>
      )}
      {options.qualities.map(({ height, plan }) => (
        <label key={height}>
          <input
            type="checkbox"
            disabled={busy || !!plan.problem}
            checked={!plan.problem && heights.includes(height)}
            aria-label={
              "최대 " +
              height +
              "p · " +
              (plan.problem ?? "예상 " + size(plan.bytes))
            }
            onChange={(e) =>
              change(
                e.target.checked
                  ? [...heights, height]
                  : heights.filter((v) => v !== height),
              )
            }
          />
          <span>최대 {height}p</span>
          <small title={plan.ffmpeg ? conversion(plan, true) : undefined}>
            {plan.problem ? "변환 불가" : "예상 " + size(plan.bytes)}
          </small>
          {plan.first && (
            <small>
              {reason(plan.first)}
              {plan.ffmpeg && " · FFmpeg 사용"}
            </small>
          )}
        </label>
      ))}
      {[...new Set(options.qualities.map(({ plan }) => plan.problem))].map(
        (problem) =>
          problem &&
          problem !== options.base.problem && (
            <small key={problem} className="warning">
              {problem}
            </small>
          ),
      )}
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
  if (!plan) return <small>확인 중…</small>;
  if (plan.problem)
    return (
      <small>
        {plan.first && reason(plan.first) + " · "}
        {plan.problem} 원본만 저장합니다.
      </small>
    );
  if (selected) return null;
  // Keep codec details out of the layout but available on hover and to tests.
  return (
    <small title={conversion(plan, secure)}>
      {plan.first && reason(plan.first) + " · FFmpeg 사용 · "}추가 예상{" "}
      {size(plan.bytes)}
    </small>
  );
}
function conversion(plan: VideoPlan, secure: boolean) {
  const codec = "H.264" + (plan.audio ? "/AAC" : "");
  if (!secure) return `서버 인코딩 · ${plan.audio ? "" : "무음 · "}${codec}`;
  if (!plan.profile) return `${plan.codecs} · 재인코딩 없음`;
  return `${plan.codecs} · ${codec} 변환${plan.ffmpeg ? " · FFmpeg" : ""}`;
}
