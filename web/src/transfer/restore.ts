/// <reference types="@types/wicg-file-system-access" />
import { failed } from "../api/diagnostics";
import { pipeline } from "./pipeline";
import { reader } from "./originalReader";

import { binaryMime } from "../vault/original";
import type { Item } from "../api/schemas";
import { download } from "../shared/binary";
import { isSupportedImageMime } from "../shared/mediaFormat";

export const TEXT_LIMIT = 100000;
export const BLOB_LIMIT = 128 * 1024 * 1024;
export const largeFileHelp =
  "128 MiB 초과 원본은 데스크톱 브라우저에서 다운로드하세요.";
export function canStreamSave() {
  return typeof window.showSaveFilePicker === "function";
}
export function textPreview(bytes: ArrayBuffer, mime: string) {
  // Preserve raw bytes so the editor can distinguish BOM and legacy encodings.
  return new Blob([bytes.slice(0, TEXT_LIMIT)], { type: mime });
}

export async function restore(
  item: Item,
  signal: AbortSignal,
  progress: (n: number) => void,
  preview = false,
) {
  try {
    return await restoreFile(item, signal, progress, preview);
  } catch (error) {
    failed(error, undefined, signal);
    throw error;
  }
}
async function restoreFile(
  item: Item,
  signal: AbortSignal,
  progress: (n: number) => void,
  preview: boolean,
) {
  if (preview) {
    const source = await reader(item, signal);
    const mime = source.mime.toLowerCase();
    if (!isSupportedImageMime(mime)) {
      const bytes = source.count ? await source.read(0) : new ArrayBuffer(0);
      return textPreview(bytes, mime);
    }
    return collect(item, signal, progress, true, source);
  }
  return collect(item, signal, progress, false);
}
async function collect(
  item: Item,
  signal: AbortSignal,
  progress: (n: number) => void,
  preview: boolean,
  prepared?: Awaited<ReturnType<typeof reader>>,
) {
  const target = await saveTarget(item, preview);
  const stream = await target?.createWritable();
  const parts: ArrayBuffer[] = [];
  try {
    const source = prepared ?? (await reader(item, signal));
    await pipeline(
      0,
      source.count,
      signal,
      (i) => source.read(i),
      async (i, bytes) => {
        signal.throwIfAborted();
        if (stream) await stream.write(bytes);
        else parts.push(bytes);
        progress((i + 1) / source.count);
      },
    );
    signal.throwIfAborted();
    if (stream) await stream.close();
    else {
      const blob = new Blob(parts, { type: source.mime });
      if (preview) return blob;
      // Chrome can append a MIME-derived extension to an extensionless name.
      download(
        item.sealedInfo && !item.name.includes(".")
          ? blob.slice(0, blob.size, binaryMime)
          : blob,
        item.name,
      );
    }
  } catch (e) {
    await stream?.abort().catch(() => {});
    throw e;
  }
  return undefined;
}
async function saveTarget(item: Item, preview: boolean) {
  const target =
    !preview && canStreamSave()
      ? await window.showSaveFilePicker({ suggestedName: item.name })
      : null;
  if (!target && item.size > BLOB_LIMIT)
    throw Error(
      preview
        ? "메모리 미리보기는 128 MiB까지 가능합니다. " + largeFileHelp
        : largeFileHelp,
    );
  return target;
}
