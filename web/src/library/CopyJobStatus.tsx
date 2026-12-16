import { CopyProgress, ServerQualities } from "./CopyProgress";
import { qualityLabel } from "../shared/playbackQuality";
import { useLayoutEffect } from "react";
import { useWarnOnLeave } from "./useWarnOnLeave";
import {
  type CopyJob,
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
              {job.state !== "running" && (
                <span>{job.heights.map(qualityLabel).join(", ")}</span>
              )}
            </div>
            <div className="flex">
              <progress
                aria-label={`${job.name} 추가 화질 생성 진행률`}
                max={100}
                value={percent}
              />
              <span>{percent}%</span>
            </div>
            {job.state === "running" &&
              (job.activities ? (
                <CopyProgress rows={job.activities} />
              ) : (
                <ServerQualities
                  heights={job.heights}
                  completed={job.completed}
                />
              ))}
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
              <small>{jobStatus(job)}</small>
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

function jobStatus(job: CopyJob) {
  switch (job.state) {
    case "running":
      return "추가 화질 생성 중";
    case "done":
      return "완료";
    case "cancelled":
      return "취소됨";
    default:
      return (
        (job.error || "일부 화질을 생성하지 못했습니다.") +
        (job.completed.length
          ? " · " + job.completed.map(qualityLabel).join(", ") + " 완료"
          : "")
      );
  }
}
