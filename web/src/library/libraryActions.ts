import * as api from "../api/generated/client";
import type { Folder } from "../api/schemas";
import { restoreDirectory } from "./folderNames";
import { useLayout, type Panel, type View } from "./library";
import { changeTrash } from "./trash";
import type { WorkspaceState } from "./useWorkspace";

export type DialogSection = "edit" | "versions" | "location";

export function selectableKeys(
  items: readonly View[],
  dirs: readonly Folder[],
  trash: boolean,
) {
  const keys = items.map((f) => f.id);
  if (trash) keys.push(...dirs.map((f) => "folder:" + f.id));
  return keys;
}

export function selectAllEntries(
  state: Pick<
    WorkspaceState,
    "items" | "dirs" | "trash" | "hasNextPage" | "busy" | "toggle" | "mark"
  >,
) {
  const keys = selectableKeys(state.items, state.dirs, state.trash);
  if (state.hasNextPage || state.busy || !keys.length) return;
  state.toggle(true);
  state.mark(new Set(keys));
}

export function clearEntrySelection(
  state: Pick<WorkspaceState, "mark" | "toggle">,
) {
  state.mark(new Set());
  state.toggle(false);
}

export function setGridLayout(grid: boolean) {
  useLayout.setState({ grid });
}

export function toggleGridLayout(grid: boolean) {
  setGridLayout(!grid);
}

export function openNewFolderDialog(
  state: Pick<WorkspaceState, "busy" | "trash" | "show">,
) {
  if (state.busy || state.trash) return;
  state.show("newFolder");
}

export function openFilePreview(
  file: View,
  state: Pick<WorkspaceState, "busy" | "pick" | "open">,
) {
  if (state.busy) return;
  state.pick(file);
  state.open(file);
}

export function openFileRename(
  file: View,
  state: Pick<WorkspaceState, "busy" | "needsKey" | "pick" | "show">,
) {
  if (state.busy || state.needsKey(file)) return;
  state.pick(file);
  state.show("file", "edit");
}

export function openFolderManage(
  folder: Folder,
  state: Pick<WorkspaceState, "busy" | "edit" | "show">,
  section?: Extract<DialogSection, "location">,
) {
  if (state.busy) return;
  state.edit(folder.id);
  state.show("folder", section);
}

export function trashFile(
  file: View,
  state: Pick<WorkspaceState, "busy" | "run">,
) {
  if (state.busy) return;
  if (!window.confirm("파일을 휴지통으로 이동할까요?")) return;
  void state.run(() => api.trash(file.id, { revision: file.revision }), false, [
    file,
  ]);
}

export function trashFolder(
  folder: Folder,
  state: Pick<WorkspaceState, "busy" | "run">,
) {
  if (state.busy) return;
  if (!window.confirm("이 폴더와 하위 항목을 모두 휴지통으로 이동할까요?"))
    return;
  void state.run(() =>
    api.deleteFolder(folder.id, { revision: folder.revision }),
  );
}

export function restoreFile(
  file: View,
  state: Pick<WorkspaceState, "busy" | "run">,
) {
  if (state.busy) return;
  void state.run(
    () => api.restore(file.id, { revision: file.revision }),
    false,
    [file],
  );
}

export function restoreFolder(
  folder: Folder,
  state: Pick<WorkspaceState, "busy" | "folders" | "run">,
) {
  if (state.busy || folder.nameState === "pending") return;
  void state.run((signal) => restoreDirectory(folder, state.folders, signal));
}

export function canTrashOrRestoreSelection(
  batch: readonly View[],
  count: number,
  busy: boolean,
) {
  return !busy && batch.length > 0 && count === batch.length;
}

export function trashOrRestoreSelection(
  batch: View[],
  count: number,
  state: Pick<
    WorkspaceState,
    "busy" | "run" | "notify" | "trash" | "toggle" | "mark"
  >,
) {
  const { busy, run, notify, trash, toggle, mark } = state;
  if (!canTrashOrRestoreSelection(batch, count, busy)) return;
  if (
    !trash &&
    !window.confirm(batch.length + "개 파일을 휴지통으로 이동할까요?")
  )
    return;
  void run(
    async (signal) => {
      const result = await changeTrash(batch, trash, signal);
      if (result) {
        const { remaining, unknown } = result;
        mark(new Set(remaining.map((f) => f.id)));
        notify(
          (signal.aborted ? "취소" : "처리 중단") +
            " · 완료 " +
            (batch.length - remaining.length - unknown) +
            "개 · 남은 항목 " +
            remaining.length +
            "개" +
            (unknown ? " · 확인 필요 " + unknown + "개" : ""),
        );
        if (remaining.length || unknown) return;
      }
      toggle(false);
      mark(new Set());
    },
    false,
    batch,
  );
}

export type ShowPanel = (panel?: Panel, section?: DialogSection) => void;
