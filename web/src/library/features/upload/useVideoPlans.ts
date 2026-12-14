import { useState, useEffect } from "react";
import type { UploadState } from "./useUploadDraft";
import { inspectOptions, type VideoOptions } from "../../../media/packageVideo";

export function isVideo(file: File) {
  return (
    file.type.startsWith("video/") ||
    /\.(mp4|mov|m4v|webm|mkv)$/i.test(file.name)
  );
}

export function useVideoPlans({
  uploads,
  stream,
}: Pick<UploadState, "uploads" | "stream">) {
  // Keep probes alive across protection/status changes for the same File.
  const pending = stream
    ? Array.from(
        new Set(
          uploads
            .filter(
              (row) =>
                !row.skipCopy &&
                row.status !== "저장 완료" &&
                isVideo(row.file),
            )
            .map((row) => row.file),
        ),
      )
    : [];
  const [files, setFiles] = useState(pending);
  if (
    files.length !== pending.length ||
    files.some((file, i) => file !== pending[i])
  )
    setFiles(pending);
  const [cache] = useState(() => new WeakMap<File, VideoOptions>());
  const [results, setResults] = useState<{
    files: File[];
    plans: Map<File, VideoOptions>;
  }>();
  useEffect(() => {
    if (!stream) return undefined;
    const control = new AbortController();
    async function probe() {
      const plans = new Map<File, VideoOptions>();
      for (const file of files) {
        const plan =
          cache.get(file) ?? (await inspectOptions(file, control.signal));
        control.signal.throwIfAborted();
        cache.set(file, plan);
        plans.set(file, plan);
      }
      if (!control.signal.aborted) setResults({ files, plans });
    }
    void probe().catch(() => {});
    return () => control.abort();
  }, [files, stream, cache]);
  return stream && results?.files === files ? results.plans : undefined;
}
