import { copyHeight } from "../../../shared/playbackQuality";
import { trackVideo, type ObserveVideo } from "./videoProgress";
import {
  displayName,
  uploadBatch,
  type UploadNotice,
  type UploadRow,
} from "./uploads";
import { upload } from "../../../transfer/upload";
import { thumbnail } from "../../../media/thumbnail";
import { generateCopies } from "./generateCopies";
import { folderResolver } from "../../folders";
import type { Batch } from "../../uploadQueue";
import type { CopyPlan } from "../../../media/runCopyPlans";
import type { Folder } from "../../../api/schemas";

export async function sendUploads(
  state: Batch,
  folders: Folder[],
  signal: AbortSignal,
  progress: (n: number) => void,
  setUploads: (rows: UploadRow[]) => void,
  observe?: ObserveVideo,
): Promise<UploadNotice | undefined> {
  const { uploads, folder, plans, item } = state;
  if (item) await state.guard([item], signal);
  let thumbnailFailed = false;
  let warning = false;
  const results: string[] = [];
  const resolve = folderResolver(folder, folders, state.protectFolders);
  await uploadBatch(
    uploads,
    signal,
    progress,
    setUploads,
    async (row, report, saved, resumable) => {
      const { file: f, secure } = row;
      signal.throwIfAborted();
      const parent = await resolve(f, signal);
      const send = (update: typeof report) =>
        upload({
          file: f,
          folderId: parent,
          secure,
          signal,
          progress: update,
          vaultId: state.vaultId,
          replace: item,
          onResumable: resumable,
          beforeCommit: item ? () => state.guard([item], signal) : undefined,
        });
      const { version, outcome } = await transfer(
        row,
        plans?.get(f),
        signal,
        send,
        saved,
        report,
        observe,
      );
      if (outcome?.text) {
        warning ||= outcome.warning;
        results.push(displayName(f) + " · " + outcome.text);
      }
      if (!secure)
        await thumbnail(f, version, signal).catch(() => {
          if (!signal.aborted) thumbnailFailed = true;
        });
    },
    (file) => plans?.has(file) ?? false,
  );

  if (thumbnailFailed) results.push("일부 썸네일을 만들지 못했습니다.");
  if (!results.length) return undefined;
  return {
    text: "원본 저장 완료 · " + results.join(" / "),
    warning: warning || thumbnailFailed,
  };
}

async function transfer(
  row: UploadRow,
  selected: CopyPlan[] | undefined,
  signal: AbortSignal,
  send: (update: (fraction: number) => void) => Promise<string>,
  saved: () => void,
  report: (fraction: number) => void,
  observe?: ObserveVideo,
) {
  if (!selected?.length) {
    const version = await send(report);
    saved();
    return { version, outcome: undefined };
  }
  const heights = selected.map(({ height }) => copyHeight(height));
  const video = trackVideo(row, heights, report, observe);
  const original = send(video.upload);
  const controller = new AbortController();
  const copies = generateCopies(
    row,
    selected,
    original,
    AbortSignal.any([signal, controller.signal]),
    video.process,
    video.observe,
  );
  void copies.catch(() => {});
  const version = await original.catch((error: unknown) => {
    controller.abort();
    throw error;
  });
  saved();
  video.publish();
  const outcome = await copies;
  observe?.();
  return { version, outcome };
}
