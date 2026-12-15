import type { Observe } from "../../../media/copyActivity";
import { uploadBatch } from "./uploads";
import { upload } from "../../../transfer/upload";
import { thumbnail } from "../../../media/thumbnail";
import { generateCopies, selectedPlans } from "./generateCopies";
import { folderResolver } from "../../folders";
import type { Batch } from "../../uploadQueue";
import type { Folder } from "../../../api/schemas";
import type { UploadRow } from "./uploads";

export async function sendUploads(
  state: Batch,
  folders: Folder[],
  signal: AbortSignal,
  progress: (n: number) => void,
  setUploads: (rows: UploadRow[]) => void,
  observe?: Observe,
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
      const plan = plans?.get(f);
      const copy = plan && selectedPlans(row, plan).length > 0;
      const original = upload(
        f,
        await resolve(f, signal),
        secure,
        signal,
        (n) => report(copy ? n / 2 : n),
        state.vaultId,
        item,
        resumable,
        item ? () => state.guard([item], signal) : undefined,
      );
      const controller = new AbortController();
      const copies = copy
        ? generateCopies(
            row,
            plan,
            original,
            AbortSignal.any([signal, controller.signal]),
            (n) => report(0.5 + n / 2),
            observe,
          )
        : undefined;
      void copies?.catch(() => {});
      const v = await original.catch((error: unknown) => {
        controller.abort();
        throw error;
      });
      saved();
      if (copies) {
        const outcomes = await copies;
        observe?.([]);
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

  if (results.length) return "원본 저장 완료 · " + results.join(" / ");
  if (failed) return "원본을 저장했습니다. 일부 썸네일을 만들지 못했습니다.";
  return "";
}
