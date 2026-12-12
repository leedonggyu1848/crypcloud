import { put } from "../transfer/parts";
import { getThumbnailUrl } from "../api/generated/client";

export async function thumbnail(file: File, id: string, signal: AbortSignal) {
  const video = file.type.startsWith("video/");
  if (!video && !/^image\/(png|jpeg|webp|gif|avif)$/.test(file.type)) return;
  const url = URL.createObjectURL(file);
  const source = video ? document.createElement("video") : new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("timeout")), 10000);
      source.addEventListener(
        video ? "loadeddata" : "load",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      source.addEventListener(
        "error",
        () => {
          clearTimeout(timer);
          reject(Error("decode"));
        },
        { once: true },
      );
      signal.addEventListener("abort", () => reject(signal.reason), {
        once: true,
      });
      if (source instanceof HTMLVideoElement) {
        source.muted = true;
        source.playsInline = true;
      }
      source.src = url;
    });
    const [w, h] =
      source instanceof HTMLVideoElement
        ? [source.videoWidth, source.videoHeight]
        : [source.naturalWidth, source.naturalHeight];
    const ratio = Math.min(1, 480 / Math.max(w, h));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, w * ratio);
    canvas.height = Math.max(1, h * ratio);
    canvas
      .getContext("2d")!
      .drawImage(source, 0, 0, canvas.width, canvas.height);
    const image = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", 0.8),
    );
    if (image?.type === "image/webp")
      await put(
        getThumbnailUrl(id),
        await image.arrayBuffer(),
        image.type,
        signal,
      );
  } finally {
    source.removeAttribute("src");
    URL.revokeObjectURL(url);
  }
}
