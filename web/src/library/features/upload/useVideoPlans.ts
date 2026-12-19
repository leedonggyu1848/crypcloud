import { needsUpload } from "./uploads";
import { videoSelection } from "./videoSelection";
import { useState, useEffect } from "react";
import type { UploadState } from "./useUploadDraft";
import { inspectOptions, type VideoOptions } from "../../../media/packageVideo";
import { isVideoFormat } from "../../../shared/mediaFormat";

export function isVideo(file: File) {
  return isVideoFormat(file.type, file.name);
}

export function useVideoPlans({
  uploads,
  stream,
}: Pick<UploadState, "uploads" | "stream">) {
  const pending = stream
    ? uploads
        .filter((row) => !row.skipCopy && needsUpload(row) && isVideo(row.file))
        .map(({ file, secure }) => ({ file, secure }))
    : [];
  const [files, setFiles] = useState(pending);
  if (
    files.length !== pending.length ||
    files.some(
      ({ file, secure }, i) =>
        file !== pending[i]?.file || secure !== pending[i]?.secure,
    )
  )
    setFiles(pending);
  const [cache] = useState(() => ({
    plain: new WeakMap<File, VideoOptions>(),
    encrypted: new WeakMap<File, VideoOptions>(),
  }));
  const [results, setResults] = useState<{
    files: typeof pending;
    plans: Map<File, VideoOptions>;
  }>();
  useEffect(() => {
    if (!stream) return undefined;
    const control = new AbortController();
    async function probe() {
      const plans = new Map<File, VideoOptions>();
      for (const { file, secure } of files) {
        const store = secure ? cache.encrypted : cache.plain;
        const plan =
          store.get(file) ??
          (await inspectOptions(file, control.signal, !secure));
        control.signal.throwIfAborted();
        store.set(file, plan);
        plans.set(file, plan);
      }
      if (!control.signal.aborted) setResults({ files, plans });
    }
    void probe().catch(() => {});
    return () => control.abort();
  }, [files, stream, cache]);
  return stream && results?.files === files
    ? videoSelection(uploads, results.plans)
    : undefined;
}
