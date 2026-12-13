import { wrap, transfer, proxy, type Remote } from "comlink";

import type { Profile, VideoPlan } from "./transcode";
import type { SegmentWorker } from "./segment.worker";
import * as api from "../api/generated/client";
import { keys } from "../vault/keys";
import { put } from "../transfer/parts";

async function inWorker<T>(
  signal: AbortSignal,
  run: (worker: Remote<SegmentWorker>) => Promise<T>,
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
  thread.addEventListener("error", () =>
    rejectAbort(Error("영상 처리기를 시작하지 못했습니다.")),
  );
  try {
    return await Promise.race([run(worker), aborted]);
  } finally {
    signal.removeEventListener("abort", stop);
    thread.terminate();
  }
}
export async function inspectVideo(
  file: File,
  signal: AbortSignal,
  profile?: Profile,
): Promise<VideoPlan> {
  try {
    return await inWorker(signal, (worker) => worker.inspect(file, profile));
  } catch {
    signal.throwIfAborted();
    return {
      codecs: "형식 미확인",
      audio: false,
      duration: 0,
      bytes: 0,
      problem: "영상을 읽을 수 없습니다. MP4, MOV, WebM 또는 MKV를 확인하세요.",
    };
  }
}

export async function packageVideo(
  file: File,
  source: string,
  encrypted: boolean,
  signal: AbortSignal,
  progress: (value: number) => void,
  plan: VideoPlan,
) {
  if (plan.problem) throw Error(plan.problem);
  const { profile } = plan;
  let ticket: string | undefined;
  try {
    await inWorker(signal, async (worker) => {
      const remux = profile ? undefined : await worker.start(file);
      const count = (remux?.durations.length ?? plan.segments!) + 1;
      const { id } = await api.beginPlayback(source, { count }, { signal });
      if (!id) throw Error("재생 사본 ID 없음");
      ticket = id;
      signal.throwIfAborted();
      const salt = btoa(
        String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))),
      );
      const save = async (data: ArrayBuffer, index: number) => {
        signal.throwIfAborted();
        const payload = encrypted
          ? await keys().part(
              "encrypt",
              id,
              salt,
              index,
              transfer(data, [data]),
            )
          : data;
        await put(
          api.getUploadUrl(id, index),
          payload,
          "application/octet-stream",
          signal,
        );
        progress((index + 1) / count);
      };
      let durations: number[];
      if (profile) {
        durations = await worker.transcode(file, profile, proxy(save));
      } else {
        durations = remux!.durations;
        await save(remux!.init, 0);
        for (let i = 0; i < durations.length; i++) {
          signal.throwIfAborted();
          await save(await worker.next(i), i + 1);
        }
      }
      signal.throwIfAborted();
      const meta = JSON.stringify({ id, source, salt, durations });
      const manifest = encrypted
        ? await keys().seal("playback/" + id, meta)
        : meta;
      await api.commit(id, { manifest }, { signal });
    });
  } catch (e) {
    if (ticket) await api.cancel(ticket).catch(() => {});
    throw e;
  }
}
