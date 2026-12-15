import { decodeText, type TextSource } from "./text/encoding";
import { textFormat } from "./textFormat";
import { mayLeave } from "./text/leave";
import { dashMessage } from "../media/dashMessage";
import { listRenditions, PlaybackError, type Copy } from "../media/playback";
import { isSupportedImageMime, isVideoFormat } from "../shared/mediaFormat";
import { useEffect, useState } from "react";
import type { useOperation } from "./useOperation";
import { restore, TEXT_LIMIT } from "../transfer/restore";
import type { Panel, View } from "./library";

export function isVideoItem(item: View) {
  return (
    mayHaveCopies(item) ||
    isVideoFormat(item.mime.toLowerCase(), item.display) ||
    /\.ogv$/i.test(item.display)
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
    // The original still goes through manifest, size and part checks.
    return [];
  }
}

export function usePreview(
  {
    show,
    pick,
    item,
  }: { item?: View; show: (panel: Panel) => void; pick: (item: View) => void },
  {
    read: run,
    progress,
  }: Pick<ReturnType<typeof useOperation>, "read" | "progress">,
  opened: boolean,
) {
  const needsKey = (f: View) => f.mode === "ENCRYPTED" && !opened;
  const [preview, display] = useState<{
    copies?: Copy[];
    dash?: boolean;
    url?: string;
    source?: TextSource;
    edit?: boolean;
    readOnlyReason?: string | null;
    truncated?: boolean;
    mime: string;
  }>();
  if (preview && item && needsKey(item)) display(undefined);
  useEffect(
    () => () => {
      if (preview?.url) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );
  function open(f: View, dash = false, edit = false) {
    if (!mayLeave()) return;
    if (needsKey(f)) {
      show("keys");
      return;
    }
    void run(
      async (signal) => {
        const copies = await discover(f, signal, dash);
        if (copies.length || (!dash && isVideoItem(f))) {
          pick(f);
          display({ mime: "stream", copies, dash });
          show("preview");
          return;
        }
        if (dash) throw Error("재생용 사본이 없습니다. 원본으로 재생하세요.");
        const blob = await restore(f, signal, progress, true);
        if (!blob) return;
        const content = await previewContent(blob, f, edit);
        signal.throwIfAborted();
        pick(f);
        display(content);
        show("preview");
      },
      true,
      [f],
    );
  }
  function editPreview() {
    if (preview?.source && !preview.readOnlyReason)
      display({ ...preview, edit: true });
  }
  return { open, preview, display, needsKey, editPreview };
}

async function previewContent(blob: Blob, item: View, edit: boolean) {
  const mime = blob.type;
  if (isSupportedImageMime(mime))
    return { url: URL.createObjectURL(blob), mime };
  const truncated = item.size > TEXT_LIMIT;
  const source = decodeText(
    new Uint8Array(await blob.arrayBuffer()),
    truncated,
  );
  if (textFormat(item.display, mime) && !source.text.includes("\0"))
    source.ambiguous = false;
  const reason = readOnlyReason(source, truncated);
  return {
    mime,
    source,
    truncated,
    readOnlyReason: reason,
    edit: edit && !reason,
  };
}

function readOnlyReason(source: TextSource, truncated: boolean) {
  return truncated
    ? `원본이 더 길어 앞부분만 표시합니다. ${TEXT_LIMIT.toLocaleString()}바이트까지 편집할 수 있습니다.`
    : source.encoding === "unknown" || source.text.includes("\0")
      ? "지원하지 않는 인코딩이거나 바이너리 데이터가 있어 읽기만 가능합니다."
      : null;
}
