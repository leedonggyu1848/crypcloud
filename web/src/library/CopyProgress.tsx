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
        "약 " + Math.round((row.encoded * 30) / elapsed) + " fps",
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
    <div key={row.height} className="flex">
      <small>
        {row.height ? row.height + "p" : "기본 MP4"} · {details(row, now)}
      </small>
      {(row.state === "waiting" || row.state === "running") && (
        <button
          onClick={row.cancel}
          aria-label={
            (row.height ? row.height + "p" : "기본 MP4") + " 변환 취소"
          }
        >
          취소
        </button>
      )}
    </div>
  ));
}
