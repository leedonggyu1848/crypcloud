import { size } from "../shared/size";
import { nameKey } from "./names";
import { unknownName } from "./folderNames";
import type { nameIndex } from "./nameIndex";
import { create } from "zustand";
import { allFiles, trashSection, type Section } from "./sections";
import type { Library, Folder, Item } from "../api/schemas";
export { size };

export function originalNameNotice(current: Item["mode"], next: Item["mode"]) {
  if (current === next) return "";
  const protection = next === "ENCRYPTED" ? "암호화" : "비암호화";
  return (
    "\n" + protection + "로 전환되며 해당 원본을 올릴 때의 파일명을 사용합니다."
  );
}

export const useLayout = create<{ compact: boolean; grid: boolean }>(() => ({
  compact: false,
  grid: false,
}));
export function infoLocked(file: Item) {
  return file.sealedInfo != null && file.storedSize === undefined;
}
export function fileSize(file: Item) {
  return infoLocked(file) ? "크기 잠김" : size(file.size);
}
export function keyAction(data?: Library) {
  return data?.keyCheck ? "키 잠금 해제" : "키 설정";
}
export const panelTitles = {
  keys: "키 설정",

  newFolder: "새 폴더",
  folder: "폴더 관리",
  file: "파일 정보",
  preview: "원본 열기",
} as const;
export type ExtensionId = `feature:${string}`;
export type Panel = keyof typeof panelTitles | ExtensionId;
export type View = Item & { display: string };

export function entryNameId(entry: View | Folder) {
  return ("mode" in entry ? "file-name-" : "folder-name-") + entry.id;
}

export function folderTrail(tree: Map<string, Folder>, current: string) {
  if (!current) return [];
  const seen = new Set<string>();
  const trail: Folder[] = [];
  let node = tree.get(current);
  while (node && !seen.has(node.id)) {
    trail.push(node);
    // Consume each folder once, even if a stale parent link forms a cycle.
    seen.add(node.id);
    node = node.parentId ? tree.get(node.parentId) : undefined;
  }
  return trail.toReversed();
}

function activeFolders(
  data?: Library,
  indexed?: ReadonlyMap<string, Folder>,
): Folder[] {
  const folders = indexed ? [...indexed.values()] : (data?.folders ?? []);
  return folders.filter((f) => !f.trashed);
}

export function visibleEntries(
  data: Library | undefined,
  folder: string,
  search: string,
  filter: Section,
  names: Record<string, string>,
  failed?: ReadonlySet<string>,
  global?: ReturnType<ReturnType<typeof nameIndex>["search"]> & {
    tree?: ReadonlyMap<string, Folder>;
  },
) {
  const trash = filter.id === trashSection.id;
  const folders = activeFolders(data, global?.tree);
  const tree = new Map(folders.map((f) => [f.id, f]));
  const trail = folderTrail(tree, folder);
  const path = (parent: string | null) =>
    ["내 저장소", ...folderTrail(tree, parent ?? "").map((f) => f.name)].join(
      " / ",
    );
  const query = search.trim().toLowerCase();
  const matches = (name: string) => name.toLowerCase().includes(query);
  const matchFolder = (f: Folder) =>
    !query || (!unknownName(f) && matches(f.name));
  const dirs = visibleFolders(
    filter,
    folder,
    folders,
    matchFolder,
    global?.dirs,
    data,
  );
  const candidates = global
    ? global.items.map(({ file, name, failed: invalid }) => ({
        ...file,
        display: name ?? (invalid ? "파일명 인증 실패" : "암호화된 파일"),
      }))
    : (data?.files || [])
        .filter((f) =>
          trash ? !!f.trashed : !f.trashed && (f.folderId || "") === folder,
        )
        .map((f) => ({
          ...f,
          display:
            f.mode === "PLAIN"
              ? f.name
              : failed?.has(nameKey(f))
                ? "파일명 인증 실패"
                : Object.hasOwn(names, nameKey(f))
                  ? names[nameKey(f)]!
                  : "암호화된 파일",
        }))
        .filter((f) => matches(f.display));
  const items = filter.matches ? candidates.filter(filter.matches) : candidates;
  return { folders, trail, items, dirs, trash, path };
}
function visibleFolders(
  filter: Section,
  folder: string,
  folders: Folder[],
  matchFolder: (f: Folder) => boolean,
  global: Folder[] | undefined,
  data?: Library,
): Folder[] {
  if (global) return filter.id === allFiles.id ? global : [];
  if (filter.id === trashSection.id)
    return data?.folders.filter((f) => f.trashed && matchFolder(f)) ?? [];
  if (filter.id !== allFiles.id) return [];
  return folders.filter((f) => (f.parentId || "") === folder && matchFolder(f));
}
