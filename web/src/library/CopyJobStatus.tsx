import { CopyProgress } from "./CopyProgress";
import { useLayoutEffect } from "react";
import { useWarnOnLeave } from "./useWarnOnLeave";
import {
  clearEncryptedJobs,
  cancelCopyJob,
  dismissCopyJob,
  useCopyJobs,
} from "./copyJobs";

export function CopyJobStatus({ opened }: { opened: boolean }) {
  const jobs = useCopyJobs((state) => state.jobs);
  useLayoutEffect(() => {
    if (!opened) clearEncryptedJobs();
  }, [opened]);
  useWarnOnLeave(jobs.some((job) => job.state === "running"));
  const encrypting = jobs.some(
    (job) => job.state === "running" && job.encrypted,
  );
  if (!jobs.length) return null;
  return (
    <section
      aria-busy={encrypting}
      className="copy-jobs"
      aria-label="추가 화질 생성 작업"
    >
      {jobs.map((job) => {
        const percent = Math.round(job.progress * 100);
        return (
          <output key={job.id} className="copy-job">
            <div className="flex">
              <strong>{job.name}</strong>
              <span>
                {job.heights
                  .map((height) => (height ? `${height}p` : "기본 MP4"))
                  .join(", ")}
              </span>
            </div>
            <div className="flex">
              <progress
                aria-label={`${job.name} 추가 화질 생성 진행률`}
                max={100}
                value={percent}
              />
              <span>{percent}%</span>
            </div>
            {job.state === "running" && <CopyProgress rows={job.activities} />}
            <div className="flex">
              {job.retry && (
                <button
                  onClick={() => {
                    dismissCopyJob(job.id);
                    job.retry?.();
                  }}
                >
                  미완료 화질 재시도
                </button>
              )}
              <small>
                {job.state === "running"
                  ? "추가 화질 생성 중"
                  : job.state === "done"
                    ? "완료"
                    : job.state === "cancelled"
                      ? "취소됨"
                      : job.error || "일부 화질을 생성하지 못했습니다."}
                {job.completed.length > 0 &&
                  ` · ${job.completed.map((height) => (height ? `${height}p` : "기본 MP4")).join(", ")} 완료`}
              </small>
              {job.state === "running" ? (
                <button onClick={() => cancelCopyJob(job.id)}>취소</button>
              ) : (
                <button onClick={() => dismissCopyJob(job.id)}>닫기</button>
              )}
            </div>
          </output>
        );
      })}
    </section>
  );
}
