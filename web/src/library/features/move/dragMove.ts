import type { Folder, Item } from "../../../api/schemas";
import type { View } from "../../library";
import type { FileDragEnvironment } from "../../fileDrag";
import { fileKey, visibleSelection } from "../../selection";
import { moveSelection } from "./move";

type Availability = Pick<
  FileDragEnvironment,
  "trash" | "busy" | "panel" | "warning" | "error" | "displayOnly" | "data"
>;
export function canStartFileDrag(env: Availability) {
  return (
    !env.trash &&
    !env.busy &&
    !env.panel &&
    !env.warning &&
    !!env.data &&
    !env.error &&
    !env.displayOnly
  );
}

export type ResolvedDragBatch =
  | { ok: true; batch: View[]; fromSelection: boolean }
  | { ok: false; hidden: number; message: string };

export function resolveDragBatch(
  file: View,
  items: readonly View[],
  selected: ReadonlySet<string>,
): ResolvedDragBatch {
  if (!selected.has(fileKey(file)))
    return { ok: true, batch: [file], fromSelection: false };
  const { files: batch, hidden } = visibleSelection({ items, selected });
  if (hidden > 0)
    return {
      ok: false,
      hidden,
      message:
        "선택한 파일 " +
        hidden +
        "개가 보이지 않습니다. 검색어와 필터를 지우거나 파일을 다시 선택한 후 이동하세요.",
    };
  return { ok: true, batch, fromSelection: true };
}

export function canDropOnFolder(
  targetFolderId: string,
  batch: readonly Pick<Item, "folderId">[],
  env: Availability & { folder: string; folders: readonly Folder[] },
) {
  if (!batch.length || !canStartFileDrag(env) || targetFolderId === env.folder)
    return false;
  if (batch.every((file) => (file.folderId ?? "") === targetFolderId))
    return false;
  if (!targetFolderId) return true;
  const target = env.folders.find((folder) => folder.id === targetFolderId);
  return !!target && !target.trashed;
}

export function autoScrollStep(
  clientY: number,
  viewportHeight: number,
  edge = 64,
  maxStep = 18,
) {
  if (viewportHeight <= 0 || edge <= 0 || maxStep <= 0) return 0;
  const zone = Math.min(edge, viewportHeight / 4);
  if (clientY >= 0 && clientY < zone)
    return -Math.max(1, Math.ceil(((zone - clientY) / zone) * maxStep));
  const bottomStart = viewportHeight - zone;
  if (clientY <= viewportHeight && clientY > bottomStart)
    return Math.max(1, Math.ceil(((clientY - bottomStart) / zone) * maxStep));
  return 0;
}

export function performDragMove(
  env: FileDragEnvironment,
  drag: Extract<ResolvedDragBatch, { ok: true }>,
  folderId: string,
) {
  const { batch, fromSelection } = drag;
  return env.run(
    async (signal) => {
      const failed = await moveSelection(batch, folderId, signal);
      const failedFiles = batch.filter((file) => failed.has(file.id));
      if (fromSelection) {
        env.mark(new Set(failedFiles.map(fileKey)));
        if (!failed.size) env.toggle(false);
      }
      if (!failed.size) {
        env.notify(batch.length + "개 파일을 이동했습니다.");
        return;
      }
      const details = failedFiles.map(
        (file) =>
          file.display +
          " (" +
          file.id.slice(0, 8) +
          ") · " +
          failed.get(file.id),
      );
      env.notify(
        "이동 실패 또는 확인 필요 · " +
          failed.size +
          "개\n" +
          details.join("\n"),
      );
    },
    true,
    batch,
  );
}
