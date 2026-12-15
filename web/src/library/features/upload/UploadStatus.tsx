import { CopyProgress } from "../../CopyProgress";
import { useEffect } from "react";
import { useStore } from "zustand";
import { X, Upload, CircleCheck } from "lucide-react";
import { useWarnOnLeave } from "../../useWarnOnLeave";
import type { Queue } from "./queue";
import { UploadResult } from "./Protection";
import type { UploadRow } from "./uploads";

const labels = {
  queued: "업로드 대기",
  running: "업로드 중",
};
function JobLabel({
  state,
  files,
}: {
  state: keyof typeof labels | "failed";
  files: UploadRow[];
}) {
  if (state === "failed")
    return <strong className="danger">업로드 실패</strong>;
  return (
    <>
      <Upload />
      <span className="truncate" title={files[0]?.file.name}>
        {labels[state]}
        {files.length > 0 && " · " + files[0]?.file.name}
        {files.length > 1 && " 외 " + (files.length - 1) + "개"}
      </span>
    </>
  );
}

export function UploadStatus({ queue }: { queue: Queue }) {
  const { jobs, message, completed } = useStore(queue.store);
  const active = jobs.some((job) => job.state !== "failed");
  useWarnOnLeave(active);
  if (completed && !jobs.length && !message)
    return <Completed queue={queue} count={completed} />;
  if (!jobs.length && !message) return null;
  return (
    <section
      aria-busy={active}
      className="upload-status"
      aria-label="백그라운드 업로드"
    >
      {jobs.map((job, i) => {
        const { batch, state, progress, error, controller } = job;
        const files = batch.uploads.filter((r) => r.status !== "저장 완료");
        return (
          <div key={i}>
            <div className="upload-progress flex">
              <JobLabel files={files} state={state} />
              {state === "running" && <UploadProgress progress={progress} />}
              {state === "failed" && (
                <button onClick={() => queue.retry(job)}>
                  {files.length}개 다시 업로드
                </button>
              )}
              <button
                title={state === "failed" ? "실패 내역 닫기" : "취소"}
                aria-label={
                  state === "failed"
                    ? "실패 내역 닫기"
                    : files[0]?.file.name + " 업로드 취소"
                }
                disabled={controller.signal.aborted}
                onClick={() => queue.cancel(job)}
              >
                <X />
              </button>
            </div>
            {state === "running" && <CopyProgress rows={job.activities} />}
            {error && (
              <>
                <div role="alert">{error}</div>
                <ul className="upload-report">
                  {batch.uploads.map((row, index) => (
                    <UploadResult key={index} row={row} />
                  ))}
                </ul>
              </>
            )}
          </div>
        );
      })}
      {message && (
        <div role="alert" className="notice">
          {message}
          <button
            title="업로드 알림 닫기"
            onClick={() => queue.store.setState({ message: "" })}
          >
            <X />
          </button>
        </div>
      )}
    </section>
  );
}

function Completed({ queue, count }: { queue: Queue; count: number }) {
  useEffect(() => {
    const timer = setTimeout(
      () => queue.store.setState({ completed: undefined }),
      3500,
    );
    return () => clearTimeout(timer);
  }, [queue]);
  return (
    <output className="upload-status flex">
      <CircleCheck />
      파일 {count}개 업로드 완료
    </output>
  );
}

function UploadProgress({ progress }: { progress: number }) {
  return (
    <>
      <progress aria-label="업로드 진행률" max="1" value={progress} />
      <small>{Math.floor(progress * 100)}%</small>
    </>
  );
}
