import { failed } from "../api/diagnostics";
import { during } from "../api/failureStep";
import type { Item } from "../api/schemas";
import { reader, rangeReader } from "../transfer/originalReader";
import { CHUNK } from "../transfer/parts";

async function control(signal: AbortSignal) {
  const sw = navigator.serviceWorker;
  if (!sw)
    throw Error(
      "원본 스트리밍에는 HTTPS 또는 localhost와 서비스 워커가 필요합니다.",
    );
  await sw.register("/stream-worker.js");
  signal.throwIfAborted();
  if (sw.controller) return;
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(Error("스트리밍 준비 시간이 초과됐습니다. 새로고침하세요.")),
      15000,
    );
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timeout);
        reject(signal.reason);
      },
      { once: true },
    );
    sw.addEventListener(
      "controllerchange",
      () => {
        clearTimeout(timeout);
        resolve();
      },
      { once: true, signal },
    );
  });
}
export async function openOriginal(item: Item, signal: AbortSignal) {
  const source = await reader(item, signal);
  if (
    source.mime.toLowerCase() === "video/mp4" &&
    typeof MediaSource !== "undefined"
  ) {
    const { originalStream } = await import("./originalStream");
    const stream = await during("MEDIA_SOURCE", () =>
      originalStream(source, signal),
    );
    if (stream) return stream;
  }
  await during("SERVICE_WORKER", () => control(signal));
  return nativeStream(rangeReader(source, signal), signal);
}

function nativeStream(
  source: ReturnType<typeof rangeReader>,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  let reported = false;
  const url = location.origin + "/__original/" + crypto.randomUUID();
  const mime = /^video\/[a-z0-9.+-]+$/i.test(source.mime)
    ? source.mime
    : "application/octet-stream";
  navigator.serviceWorker.addEventListener(
    "message",
    (event) => {
      if (
        event.source !== navigator.serviceWorker.controller ||
        !event.data?.original
      )
        return;
      const port = event.ports[0];
      if (!port) return;
      if (event.data.original !== url) {
        port.postMessage(null);
        port.close();
        return;
      }
      const request = new AbortController();
      const stop = () => {
        request.abort();
        port.postMessage(null);
        port.close();
        signal.removeEventListener("abort", stop);
      };
      signal.addEventListener("abort", stop, { once: true });
      port.addEventListener(
        "message",
        ({ data }: MessageEvent<[number, number] | null>) => {
          if (!data) {
            stop();
            return;
          }
          const [start, end] = data;
          void source
            .read(
              start,
              Math.min(end, start + CHUNK - (start % CHUNK)),
              request.signal,
            )
            .then((bytes) => {
              if (!request.signal.aborted) port.postMessage(bytes, [bytes]);
              return undefined;
            })
            .catch((error: unknown) => {
              if (!request.signal.aborted && !reported) {
                reported = true;
                failed(error, "RANGE", signal);
              }
              stop();
            });
        },
      );
      port.start();
      port.postMessage({ size: source.size, mime });
    },
    { signal },
  );
  return url;
}
