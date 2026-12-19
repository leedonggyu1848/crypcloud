import "./copyProgress.css";
import { ChevronDown, CircleCheck, Clock3, X } from "lucide-react";
import { frameRate } from "../media/renditions";
import { qualityLabel } from "../shared/playbackQuality";
import { useEffect, useState } from "react";
import { reason, type Activity } from "../media/copyActivity";

function details(row: Activity, now: number) {
  if (row.state !== "running")
    return {
      waiting: "대기 중",
      done: "게시 완료",
      failed: "실패",
      cancelled: "취소됨",
    }[row.state];
  const elapsed = (row.updated - row.started) / 1000;
  const remaining = ((row.duration - row.encoded) * elapsed) / row.encoded;
  const info = [row.engine];
  if (row.first) info.push(reason(row.first)!);
  if (row.engine !== "MP4 재포장") {
    info.push("인코딩 " + Math.floor((row.encoded * 100) / row.duration) + "%");
    if (elapsed > 1 && row.encoded > 0 && remaining > 0) {
      info.push(
        "약 " + Math.round((row.encoded * frameRate) / elapsed) + " fps",
        "인코딩 약 " + Math.ceil(remaining) + "초 남음",
      );
    }
  }
  if (row.staged) info.push("전송 대기 중인 임시 조각 " + row.staged + "개");
  info.push(
    "암호화 " + Math.floor(row.encrypted * 100) + "%",
    "전송 " + Math.floor(row.uploaded * 100) + "%",
  );
  if (now - row.updated > 30000) info.push("30초 이상 진행 정보 없음");
  return info.join(" · ");
}
export function CopyProgress({ rows }: { rows?: Activity[] }) {
  const [now, set] = useState(() => performance.now());
  const active = rows?.some((r) => r.state === "running");
  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(() => set(performance.now()), 5000);
    return () => clearInterval(timer);
  }, [active]);
  return rows?.map((row) => (
    <LocalQuality key={row.height} row={row} now={now} />
  ));
}

function LocalQuality({ row, now }: { row: Activity; now: number }) {
  const label = qualityLabel(row.height);
  const running = row.state === "running";
  const cancel = running || row.state === "waiting";
  const remux = row.engine === "MP4 재포장";
  const encoded = row.duration > 0 ? row.encoded / row.duration : 0;
  const fraction = remux ? row.uploaded : (encoded + row.uploaded) / 2;
  const stage =
    row.uploaded >= 1 ? "게시 중" : remux || encoded >= 1 ? "전송" : "변환";
  return (
    <div className="quality-line" data-state={row.state}>
      {running ? (
        <details>
          <summary>
            <ProgressLine label={label} value={fraction} status={stage} />
            <ChevronDown />
          </summary>
          <small>{details(row, now)}</small>
        </details>
      ) : (
        <ProgressLine
          label={label}
          value={row.state === "done" ? 1 : fraction}
          status={details(row, now)}
        />
      )}
      {cancel && (
        <button onClick={row.cancel} title={label + " 변환 취소"}>
          <X />
        </button>
      )}
    </div>
  );
}

export function ProgressLine({
  label,
  value,
  status,
}: {
  label: string;
  value: number;
  status: string;
}) {
  const percent = Math.floor(value * 100);
  return (
    <span className="progress-line">
      <b>{label}</b>
      <progress aria-label={label + " 진행률"} max={1} value={value} />
      <span>{status}</span>
      <span>{percent}%</span>
    </span>
  );
}

export function ServerQualities({
  heights,
  completed,
}: {
  heights: number[];
  completed: number[];
}) {
  return (
    <ul className="server-qualities">
      {heights.map((height) => {
        const done = completed.includes(height);
        return (
          <li key={height} data-done={done}>
            {done ? <CircleCheck /> : <Clock3 />}
            {qualityLabel(height)}
            <span className="sr-only">{done ? " 완료" : " 미완료"}</span>
          </li>
        );
      })}
    </ul>
  );
}
