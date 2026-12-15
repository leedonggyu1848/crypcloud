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
            이 영상 사본 생성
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
        <small>선택하지 않으면 기본 사본만 생성합니다.</small>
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
          <small>
            {plan.ffmpeg && "FFmpeg · "}
            {plan.problem ? "변환 불가" : "예상 " + size(plan.bytes)}
          </small>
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
  if (!secure && plan && !plan.problem)
    return (
      <small>
        서버 인코딩 · {!plan.audio && "무음 · "}H.264{plan.audio ? "/AAC" : ""}{" "}
        · 30fps {!selected && "· 추가 예상 " + size(plan.bytes)}
      </small>
    );
  return (
    <>
      {localAdvice(plan, selected)}
      {plan?.copyAac && !plan.problem && (
        <small>AAC 오디오는 원본 그대로 복사합니다.</small>
      )}
    </>
  );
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
      {plan.ffmpeg && "FFmpeg · "}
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
