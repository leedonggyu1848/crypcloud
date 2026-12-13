import { listRenditions, type Copy } from "../media/playback";
import { useEffect, useState } from "react";
import type { Item } from "../api/schemas";
import { restore, TEXT_LIMIT } from "../transfer/restore";
import type { Panel, View } from "./library";

export function isVideoItem(item: View) {
  return (
    !!item.playback ||
    item.mime.startsWith("video/") ||
    /\.(mp4|webm|mov|m4v|ogv|mkv)$/i.test(item.display)
  );
}

export function mayHaveCopies(item: View) {
  // Encrypted files and some desktop uploads have no useful MIME type.
  return (
    item.mode === "ENCRYPTED" ||
    item.mime === "application/octet-stream" ||
    isVideoItem(item)
  );
}

export function usePreview(
  needsKey: (item: View) => boolean,
  show: (panel: Panel) => void,
  run: (
    job: (signal: AbortSignal) => Promise<void>,
    keep: boolean,
    targets: Item[],
  ) => Promise<void>,
  progress: (n: number) => void,
) {
  const [preview, display] = useState<{
    copies?: Copy[];
    url?: string;
    text?: string;
    truncated?: boolean;
    mime: string;
  }>();
  useEffect(
    () => () => {
      if (preview?.url) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );
  function open(f: View) {
    if (needsKey(f)) {
      show("키 관리");
      return;
    }
    void run(
      async (signal) => {
        const copies = mayHaveCopies(f) ? await listRenditions(f, signal) : [];
        if (copies.length) {
          display({ mime: "stream", copies });
          show("원본 열기");
          return;
        }
        const blob = await restore(f, signal, progress, true);
        if (!blob) return;
        const mime = blob.type;
        if (mime.startsWith("text/") || mime === "application/json")
          display({
            text: await blob.text(),
            truncated: f.size > TEXT_LIMIT,
            mime,
          });
        else if (
          /^image\/(png|webp|jpeg|avif|gif)$/.test(mime) ||
          mime.startsWith("video/")
        )
          display({ url: URL.createObjectURL(blob), mime });
        else
          throw Error("지원되지 않는 형식입니다. 원본 다운로드를 이용하세요.");
        show("원본 열기");
      },
      true,
      [f],
    );
  }

  return { open, preview, display };
}
