import { transfer } from "comlink";
import { during, mark } from "../api/failureStep";
import {
  renditionScopes,
  type Quality,
  type RenditionContext,
} from "./renditions";
import * as api from "../api/generated/client";
import { keys } from "../vault/keys";
import { sendPart } from "../transfer/sendPart";
import { sha } from "../shared/binary";

function segmentSalt() {
  return btoa(
    String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))),
  );
}

export function copyWriter(
  context: RenditionContext,
  signal: AbortSignal,
  failure: AbortController,
  progress: (index: number) => void,
  encrypted?: (index: number) => void,
) {
  const salt = segmentSalt();
  const pending = new Set<Promise<void>>();
  let completed = 0;
  const save = async (data: ArrayBuffer, index: number) => {
    signal.throwIfAborted();
    const payload = await during("COPY_ENCRYPT", () =>
      keys().part("encrypt", context, salt, index, transfer(data, [data])),
    );
    const digest = await sha(payload);
    encrypted?.(index);
    if (pending.size >= 2) await Promise.race(pending);
    signal.throwIfAborted();
    const writing = during("COPY_UPLOAD", () =>
      sendPart(api.getUploadUrl(context.id, index), payload, signal, digest),
    ).then(() => {
      pending.delete(writing);
      return signal.aborted ? undefined : progress(completed++);
    });
    pending.add(writing);
    void writing.catch((error: unknown) => failure.abort(error));
  };
  return { save, salt, drain: () => Promise.all(pending) };
}

export async function publishCopy(
  context: RenditionContext,
  salt: string,
  durations: number[],
  count: number,
  height: Quality | undefined,
  signal: AbortSignal,
) {
  const { id, source } = context;
  signal.throwIfAborted();
  if (durations.length + 1 !== count)
    throw mark(Error("재생 구간 누락"), "SEGMENT_TIME");
  const meta = JSON.stringify({ id, source, salt, durations, height });
  const manifest = await during("COPY_ENCRYPT", () =>
    keys().seal(renditionScopes(context).manifest, meta),
  );
  await during("COPY_PUBLISH", () => api.commit(id, { manifest }, { signal }));
}
