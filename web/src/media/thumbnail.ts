import { put } from "../transfer/parts";
import { getThumbnailUrl } from "../api/generated/client";
import { isSupportedImageMime, isVideoMime } from "../shared/mediaFormat";

function waitFor(
  source: HTMLVideoElement | HTMLImageElement,
  event: "load" | "loadedmetadata" | "seeked",
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const listeners = new AbortController();
  const options = { once: true, signal: listeners.signal };
  return new Promise<void>((resolve, reject) => {
    source.addEventListener(event, () => resolve(), options);
    source.addEventListener("error", () => reject(Error("decode")), options);
    signal.addEventListener("abort", () => reject(signal.reason), options);
  }).finally(() => listeners.abort());
}

function capture(source: HTMLVideoElement | HTMLImageElement) {
  const [w, h] =
    source instanceof HTMLVideoElement
      ? [source.videoWidth, source.videoHeight]
      : [source.naturalWidth, source.naturalHeight];
  if (!w || !h) throw Error("영상 크기 오류");
  const ratio = Math.min(1, 480 / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, w * ratio);
  canvas.height = Math.max(1, h * ratio);
  const context = canvas.getContext("2d")!;
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return context;
}

function visibleFrame(context: CanvasRenderingContext2D) {
  const { width, height } = context.canvas;
  const { data } = context.getImageData(0, 0, width, height);
  // Skip empty captures and black lead-ins, allowing for compression noise.
  let visible = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (
      data[i + 3]! > 0 &&
      Math.max(data[i]!, data[i + 1]!, data[i + 2]!) > 12
    ) {
      if (++visible >= width * height * 0.005) return true;
    }
  }
  return false;
}

async function videoFrame(url: string, signal: AbortSignal) {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  try {
    const metadata = waitFor(video, "loadedmetadata", signal);
    video.src = url;
    await metadata;
    if (!Number.isFinite(video.duration) || video.duration <= 0)
      throw Error("영상 길이 오류");
    for (const fraction of [0.1, 0.35, 0.65, 0.9]) {
      const ready = waitFor(video, "seeked", signal);
      video.currentTime = video.duration * fraction;
      await ready;
      const context = capture(video);
      if (visibleFrame(context)) return context.canvas;
    }
    throw Error("유효한 영상 프레임 없음");
  } finally {
    video.removeAttribute("src");
    video.load();
  }
}

async function imageFrame(url: string, signal: AbortSignal) {
  const image = new Image();
  const ready = waitFor(image, "load", signal);
  image.src = url;
  await ready;
  return capture(image).canvas;
}

export async function thumbnail(file: File, id: string, signal: AbortSignal) {
  const video = isVideoMime(file.type);
  if (!video && !isSupportedImageMime(file.type)) return;
  const url = URL.createObjectURL(file);
  try {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
    const canvas = await (video ? videoFrame : imageFrame)(url, deadline);
    const image = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", 0.8),
    );
    if (image?.type !== "image/webp") throw Error("썸네일 변환 실패");
    await put(
      getThumbnailUrl(id),
      await image.arrayBuffer(),
      image.type,
      signal,
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}
