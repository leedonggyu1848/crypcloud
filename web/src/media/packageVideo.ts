import { wrap, transfer } from "comlink";

import type { SegmentWorker } from "./segment.worker";
import * as api from "../api/generated/client";
import { keys } from "../vault/keys";
import { put } from "../transfer/parts";

export async function packageVideo(
  file: File,
  source: string,
  encrypted: boolean,
  signal: AbortSignal,
  progress: (value: number) => void,
) {
  signal.throwIfAborted();
  const thread = new Worker(new URL("./segment.worker.ts", import.meta.url), {
    type: "module",
  });
  const worker = wrap<SegmentWorker>(thread);
  let rejectAbort: (reason: unknown) => void;
  const aborted = new Promise<never>((_, reject) => {
    rejectAbort = reject;
  });
  const stop = () => rejectAbort(signal.reason);
  signal.addEventListener("abort", stop, { once: true });
  try {
    const { durations, init } = await Promise.race([
      worker.start(file),
      aborted,
    ]);
    const count = durations.length + 1;
    const { id } = await api.beginPlayback(source, { count }, { signal });
    if (!id) throw Error("재생 사본 ID 없음");
    const salt = btoa(
      String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))),
    );
    const save = async (data: ArrayBuffer, index: number) => {
      const payload = encrypted
        ? await keys().part("encrypt", id, salt, index, transfer(data, [data]))
        : data;
      await put(
        api.getUploadUrl(id, index),
        payload,
        "application/octet-stream",
        signal,
      );
      progress((index + 1) / count);
    };
    try {
      await save(init, 0);
      for (let i = 0; i < durations.length; i++) {
        signal.throwIfAborted();
        await save(await Promise.race([worker.next(i), aborted]), i + 1);
      }
      const meta = JSON.stringify({ id, source, salt, durations });
      const manifest = encrypted
        ? await keys().seal("playback/" + id, meta)
        : meta;
      await api.commit(id, { manifest }, { signal });
    } catch (e) {
      await api.cancel(id).catch(() => {});
      throw e;
    }
  } finally {
    signal.removeEventListener("abort", stop);
    thread.terminate();
  }
}
