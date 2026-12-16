import { copyHeight } from "../../../shared/playbackQuality";
import { trackVideo, type ObserveVideo } from "./videoProgress";
import { uploadBatch } from "./uploads";
import { upload } from "../../../transfer/upload";
import { thumbnail } from "../../../media/thumbnail";
import { generateCopies, selectedPlans } from "./generateCopies";
import { folderResolver } from "../../folders";
import type { Batch } from "../../uploadQueue";
import type { VideoOptions } from "../../../media/packageVideo";
import type { Folder } from "../../../api/schemas";
import type { UploadRow } from "./uploads";

export async function sendUploads(
  state: Batch,
  folders: Folder[],
  signal: AbortSignal,
  progress: (n: number) => void,
  setUploads: (rows: UploadRow[]) => void,
  observe?: ObserveVideo,
) {
  const { uploads, folder, plans, item } = state;
  if (item) await state.guard([item], signal);
  let failed = false;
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
        upload(
          f,
          parent,
          secure,
          signal,
          update,
          state.vaultId,
          item,
          resumable,
          item ? () => state.guard([item], signal) : undefined,
        );
      const { version, outcomes } = await transfer(
        row,
        plans?.get(f),
        signal,
        send,
        saved,
        report,
        observe,
      );
      if (outcomes.length) results.push(f.name + " · " + outcomes.join(" · "));
      if (!secure)
        await thumbnail(f, version, signal).catch(() => {
          if (!signal.aborted) failed = true;
        });
    },
    (file) => {
      const options = plans?.get(file);
      return (
        !!options &&
        (!options.base.problem ||
          options.qualities.some(({ plan }) => !plan.problem))
      );
    },
  );

  if (results.length) return "원본 저장 완료 · " + results.join(" / ");
  if (failed) return "원본을 저장했습니다. 일부 썸네일을 만들지 못했습니다.";
  return "";
}

async function transfer(
  row: UploadRow,
  plan: VideoOptions | undefined,
  signal: AbortSignal,
  send: (update: (fraction: number) => void) => Promise<string>,
  saved: () => void,
  report: (fraction: number) => void,
  observe?: ObserveVideo,
) {
  const heights = plan
    ? selectedPlans(row, plan).map(({ height }) => copyHeight(height))
    : [];
  if (!plan || !heights.length) {
    const version = await send(report);
    saved();
    return { version, outcomes: [] };
  }
  const video = trackVideo(row, heights, report, observe);
  const original = send(video.upload);
  const controller = new AbortController();
  const copies = generateCopies(
    row,
    plan,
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
  const outcomes = await copies;
  observe?.();
  return { version, outcomes };
}
