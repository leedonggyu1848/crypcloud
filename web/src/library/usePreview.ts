import { dashMessage } from "../media/dashMessage";
import { listRenditions, PlaybackError, type Copy } from "../media/playback";
import { useEffect, useState } from "react";
import type { Item } from "../api/schemas";
import type { Source } from "../media/stream";
import { reader, restore, TEXT_LIMIT } from "../transfer/restore";
import type { Panel, View } from "./library";

export function isVideoItem(item: View) {
  return (
    mayHaveCopies(item) ||
    item.mime.startsWith("video/") ||
    /\.(mp4|webm|mov|m4v|ogv|mkv)$/i.test(item.display)
  );
}

export function mayHaveCopies(item: View) {
  return !!item.playback || !!item.hasRenditions;
}

async function discover(item: View, signal: AbortSignal, dash: boolean) {
  if (!mayHaveCopies(item)) return [];
  try {
    return await listRenditions(item, signal);
  } catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof PlaybackError)) throw error;
    if (dash) throw new Error(dashMessage(error), { cause: error });
    if (error.kind !== "network") throw error;
    // The original still goes through restore's manifest, size and part checks.
    return [];
  }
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
    dash?: boolean;
    url?: string;
    video?: Source;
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
  function open(f: View, dash = false) {
    if (needsKey(f)) {
      show("keys");
      return;
    }
    void run(
      async (signal) => {
        const copies = await discover(f, signal, dash);
        if (copies.length) {
          display({ mime: "stream", copies, dash });
          show("preview");
          return;
        }
        if (dash)
          throw Error("DASH 재생 사본이 없습니다. 원본을 다운로드하세요.");
        const source = await reader(f, signal);
        if (
          source.mime.toLowerCase() === "video/mp4" &&
          typeof MediaSource !== "undefined"
        ) {
          const { originalStream } = await import("../media/originalStream");
          const original = await originalStream(source, signal);
          signal.throwIfAborted();
          if (original) {
            display({ mime: "video/mp4", video: original });
            show("preview");
            return;
          }
        }
        const blob = await restore(f, signal, progress, true, source);
        if (!blob) return;
        const mime = blob.type;
        if (mime.startsWith("text/") || mime === "application/json")
          display({
            text: await blob.text(),
            truncated: f.size > TEXT_LIMIT,
            mime,
          });
        else {
          const url = URL.createObjectURL(blob);
          display({ url, mime, video: url });
        }
        show("preview");
      },
      true,
      [f],
    );
  }

  return { open, preview, display };
}
