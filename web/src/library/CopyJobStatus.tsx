import { useEffect, useLayoutEffect } from "react";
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
  const active = jobs.some((job) => job.state === "running" && job.encrypted);
  useEffect(() => {
    if (!active) return undefined;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active]);
  if (!jobs.length) return null;
  return (
    <section
      aria-busy={active}
      className="copy-jobs"
      aria-label="사본 생성 작업"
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
                aria-label={`${job.name} 사본 생성 진행률`}
                max={100}
                value={percent}
              />
              <span>{percent}%</span>
            </div>
            <div className="flex">
              <small>
                {job.state === "running"
                  ? "사본 생성 중"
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
