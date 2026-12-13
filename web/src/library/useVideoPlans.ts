import { useState, useEffect } from "react";
import type { WorkspaceState } from "./useWorkspace";
import { inspectVideo } from "../media/packageVideo";
import type { VideoPlan } from "../media/transcode";

export function isVideo(file: File) {
  return (
    file.type.startsWith("video/") ||
    /\.(mp4|mov|m4v|webm|mkv)$/i.test(file.name)
  );
}

export function useVideoPlans({ uploads, stream }: WorkspaceState) {
  const [results, setResults] = useState<{
    uploads: typeof uploads;
    plans: Map<File, VideoPlan>;
  }>();
  useEffect(() => {
    if (!stream) return undefined;
    const control = new AbortController();
    async function probe() {
      const plans = new Map<File, VideoPlan>();
      for (const { file, status } of uploads) {
        if (status === "저장 완료" || !isVideo(file)) continue;
        plans.set(file, await inspectVideo(file, control.signal));
      }
      if (!control.signal.aborted) setResults({ uploads, plans });
    }
    void probe().catch(() => {});
    return () => control.abort();
  }, [uploads, stream]);
  return stream && results?.uploads === uploads ? results.plans : undefined;
}
