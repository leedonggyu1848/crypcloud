import { filePanel } from "./panels";
import { isVideoItem } from "./usePreview";
import { TEXT_LIMIT } from "../transfer/restore";
import {
  Eye,
  FolderInput,
  FolderOpen,
  FolderPlus,
  LayoutGrid,
  List,
  Pencil,
  RotateCcw,
  SquareCheck,
  Trash2,
  X,
} from "lucide-react";
import type { Folder } from "../api/schemas";
import type { PublicState } from "./featureProps";
import { unknownName } from "./folderNames";
import type { View } from "./library";
import {
  canTrashOrRestoreSelection,
  clearEntrySelection,
  openFilePreview,
  openFileRename,
  openFolderManage,
  openNewFolderDialog,
  restoreFile,
  restoreFolder,
  selectableKeys,
  selectAllEntries,
  toggleGridLayout,
  trashFile,
  trashFolder,
  trashOrRestoreSelection,
} from "./libraryActions";
import type {
  ContextEntry,
  MenuContributor,
  MenuItem,
  MenuTarget,
} from "./menuContract";
import type { WorkspaceState } from "./useWorkspace";

export type { ContextEntry, MenuContributor, MenuItem, MenuTarget };

export type CoreMenuState = Pick<
  WorkspaceState,
  | "trash"
  | "busy"
  | "grid"
  | "items"
  | "dirs"
  | "folders"
  | "hasNextPage"
  | "selected"
  | "mark"
  | "toggle"
  | "show"
  | "pick"
  | "edit"
  | "nav"
  | "run"
  | "open"
  | "notify"
  | "needsKey"
>;

const featureContributors = Object.entries(
  import.meta.glob<MenuContributor>("./features/*/menu.ts", {
    eager: true,
    import: "default",
  }),
)
  .toSorted(([a], [b]) => a.localeCompare(b))
  .map(([, contributor]) => contributor);

export const registeredContributors: readonly MenuContributor[] =
  featureContributors;

export function entryKey(entry: Exclude<ContextEntry, { kind: "empty" }>) {
  return entry.kind === "file" ? entry.file.id : "folder:" + entry.folder.id;
}

export function resolveContextTarget(
  entry: ContextEntry,
  state: Pick<WorkspaceState, "items" | "dirs" | "selected" | "trash">,
): { target: MenuTarget; nextSelection?: ReadonlySet<string> } {
  if (entry.kind === "empty") return { target: entry };
  const key = entryKey(entry);
  if (state.selected.has(key) && state.selected.size > 1) {
    return {
      target: {
        kind: "selection",
        files: state.items.filter((f) => state.selected.has(f.id)),
        folders: state.trash
          ? state.dirs.filter((d) => state.selected.has("folder:" + d.id))
          : [],
      },
    };
  }
  const nextSelection =
    entry.kind === "file"
      ? new Set([entry.file.id])
      : state.trash
        ? new Set([key])
        : new Set<string>();
  return { target: entry, nextSelection };
}

function emptyMenuItems(state: CoreMenuState): MenuItem[] {
  const keys = selectableKeys(state.items, state.dirs, state.trash);
  return [
    {
      id: "core:new-folder",
      label: "새 폴더",
      icon: FolderPlus,
      disabled: state.busy || state.trash,
      order: 10,
      run: () => openNewFolderDialog(state),
    },
    {
      id: "core:select-all",
      label: "전체 선택",
      icon: SquareCheck,
      disabled: state.hasNextPage || state.busy || !keys.length,
      order: 40,
      run: () => selectAllEntries(state),
    },
    {
      id: "core:toggle-view",
      label: state.grid ? "목록 보기로 전환" : "격자 보기로 전환",
      icon: state.grid ? List : LayoutGrid,
      order: 50,
      run: () => toggleGridLayout(state.grid),
    },
  ];
}

function trashMenuItems(
  target: Exclude<MenuTarget, { kind: "empty" }>,
  state: CoreMenuState,
): MenuItem[] {
  if (target.kind === "file") {
    return [
      {
        id: "core:restore",
        label: "복원",
        icon: RotateCcw,
        disabled: state.busy,
        order: 10,
        run: () => restoreFile(target.file, state),
      },
    ];
  }
  if (target.kind === "folder") {
    return [
      {
        id: "core:restore",
        label: "복원",
        icon: RotateCcw,
        disabled: state.busy || target.folder.nameState === "pending",
        order: 10,
        run: () => restoreFolder(target.folder, state),
      },
    ];
  }
  const count = state.selected.size;
  return [
    {
      id: "core:restore",
      label: "복원",
      icon: RotateCcw,
      disabled: !canTrashOrRestoreSelection(target.files, count, state.busy),
      order: 10,
      run: () => trashOrRestoreSelection(target.files, count, state),
    },
  ];
}

function canEdit(file: View, state: CoreMenuState) {
  return (
    !!filePanel &&
    !state.busy &&
    !state.needsKey(file) &&
    file.size <= TEXT_LIMIT &&
    !isVideoItem(file) &&
    !/^image\/(png|webp|jpeg|avif|gif)$/i.test(file.mime)
  );
}

function fileMenuItems(file: View, state: CoreMenuState): MenuItem[] {
  return [
    {
      id: "core:open-file",
      label: "열기(미리보기)",
      icon: Eye,
      disabled: state.busy,
      order: 10,
      run: () => openFilePreview(file, state),
    },
    {
      id: "core:edit-content",
      label: "편집",
      icon: Pencil,
      disabled: !canEdit(file, state),
      order: 15,
      run: () => state.open(file, false, true),
    },
    {
      id: "core:rename-file",
      label: "이름 변경",
      icon: Pencil,
      disabled: state.busy || state.needsKey(file),
      order: 30,
      run: () => openFileRename(file, state),
    },
    {
      id: "core:trash-file",
      label: "휴지통으로 이동",
      icon: Trash2,
      disabled: state.busy,
      danger: true,
      order: 70,
      run: () => trashFile(file, state),
    },
  ];
}

function folderMenuItems(folder: Folder, state: CoreMenuState): MenuItem[] {
  return [
    {
      id: "core:open-folder",
      label: "열기",
      icon: FolderOpen,
      disabled: state.busy,
      order: 10,
      run: () => state.nav(folder.id),
    },
    {
      id: "core:manage-folder",
      label: "이름 변경·폴더명 암호화",
      icon: Pencil,
      disabled: state.busy,
      order: 20,
      run: () => openFolderManage(folder, state),
    },
    {
      id: "core:move-folder",
      label: "이동",
      icon: FolderInput,
      disabled: state.busy || unknownName(folder),
      order: 30,
      run: () => openFolderManage(folder, state, "location"),
    },
    {
      id: "core:trash-folder",
      label: "휴지통으로 이동",
      icon: Trash2,
      disabled: state.busy,
      danger: true,
      order: 40,
      run: () => trashFolder(folder, state),
    },
  ];
}

function selectionMenuItems(files: View[], state: CoreMenuState): MenuItem[] {
  const count = state.selected.size;
  return [
    {
      id: "core:trash-selection",
      label: "휴지통으로 이동",
      icon: Trash2,
      disabled: !canTrashOrRestoreSelection(files, count, state.busy),
      danger: true,
      order: 30,
      run: () => trashOrRestoreSelection(files, count, state),
    },
    {
      id: "core:clear-selection",
      label: "선택 해제",
      icon: X,
      disabled: state.busy,
      order: 40,
      run: () => clearEntrySelection(state),
    },
  ];
}

function builtInMenuItems(
  target: MenuTarget,
  state: CoreMenuState,
): MenuItem[] {
  if (target.kind === "empty") return emptyMenuItems(state);
  if (state.trash) return trashMenuItems(target, state);
  if (target.kind === "file") return fileMenuItems(target.file, state);
  if (target.kind === "folder") return folderMenuItems(target.folder, state);
  return selectionMenuItems(target.files, state);
}

export function buildContextMenu(
  target: MenuTarget,
  state: CoreMenuState,
  publicState: PublicState,
  contributors: readonly MenuContributor[] = registeredContributors,
): MenuItem[] {
  const items = [
    ...builtInMenuItems(target, state),
    ...contributors.flatMap((contributor) =>
      contributor.build(target, publicState),
    ),
  ];
  return items.toSorted(
    (a, b) => a.order - b.order || a.id.localeCompare(b.id),
  );
}

export function clampMenuPosition(
  anchor: { x: number; y: number },
  menu: { width: number; height: number },
  viewport: { width: number; height: number },
  margin = 8,
) {
  const left =
    anchor.x + menu.width + margin <= viewport.width
      ? Math.max(margin, anchor.x)
      : Math.max(
          margin,
          Math.min(anchor.x - menu.width, viewport.width - menu.width - margin),
        );
  const top =
    anchor.y + menu.height + margin <= viewport.height
      ? Math.max(margin, anchor.y)
      : Math.max(
          margin,
          Math.min(
            anchor.y - menu.height,
            viewport.height - menu.height - margin,
          ),
        );
  return { left, top };
}

export function isEditableTarget(target: EventTarget | null) {
  if (!(target instanceof Element)) return false;
  return !!target.closest(
    'input:not([type="checkbox"]):not([type="radio"]), textarea, select, [contenteditable="true"], [contenteditable=""]',
  );
}
