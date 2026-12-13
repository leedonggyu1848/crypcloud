import { uploadBatch } from "./uploads";
import { upload } from "../../../transfer/upload";
import { thumbnail } from "../../../media/thumbnail";
import { generateCopies } from "./generateCopies";
import { folderResolver } from "../../folders";
import type { WorkspaceState } from "../../useWorkspace";
import type { VideoOptions } from "../../../media/packageVideo";

export async function sendUploads(
  state: WorkspaceState,
  plans: Map<File, VideoOptions> | undefined,
  signal: AbortSignal,
) {
  const {
    setUploads,
    uploads,
    folder,
    folders,
    progress,
    data,
    item,
    nav,
    notify,
  } = state;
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
      const plan = plans?.get(f);
      const copy = plan && (row.heights?.length || !plan.base.problem);
      const v = await upload(
        f,
        await resolve(f, signal),
        secure,
        signal,
        (n) => report(copy ? n / 2 : n),
        data!.vaultId,
        item,
        resumable,
        item ? () => state.guard([item], signal) : undefined,
      );
      saved();
      if (copy) {
        const outcomes = await generateCopies(row, plan, v, signal, (n) =>
          report(0.5 + n / 2),
        );
        if (outcomes.length)
          results.push(f.name + " · " + outcomes.join(" · "));
      }
      if (!secure)
        await thumbnail(f, v, signal).catch(() => {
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
  nav(folder);
  if (results.length) notify("원본 저장 완료 · " + results.join(" / "));
  else if (failed)
    notify("원본을 저장했습니다. 일부 썸네일을 만들지 못했습니다.");
}
