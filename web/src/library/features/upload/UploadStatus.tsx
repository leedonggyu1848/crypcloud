import { useEffect } from "react";
import { useStore } from "zustand";
import { X, Upload } from "lucide-react";
import type { Queue } from "./queue";
import { ProtectionRow } from "./Protection";

const labels = {
  queued: "업로드 대기",
  failed: "업로드 실패",
  running: "업로드 중",
};
function useWarnOnLeave(active: boolean) {
  useEffect(() => {
    if (!active) return undefined;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active]);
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
            <div className="flex">
              <Upload />
              <span className="truncate">
                {labels[state]} · {files[0]?.file.name}
                {files.length > 1 && " 외 " + (files.length - 1) + "개"}
              </span>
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
            {error && (
              <div role="alert">
                {error}
                {batch.uploads.map((row, index) => (
                  <ProtectionRow
                    key={index}
                    row={row}
                    busy
                    offer={false}
                    change={() => {}}
                  />
                ))}
              </div>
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
    <output className="upload-status block">파일 {count}개 업로드 완료</output>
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
