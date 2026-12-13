import { nameKey } from "./names";
import { unknownName } from "./folderNames";
import type { nameIndex } from "./nameIndex";
import { create } from "zustand";
import {
  Folder as FolderIcon,
  Film,
  Image,
  FileText,
  Trash2,
  Star,
} from "lucide-react";
import type { Library, Folder, Item } from "../api/schemas";
export const useLayout = create<{ compact: boolean; grid: boolean }>(() => ({
  compact: false,
  grid: false,
}));
export const sections = [
  "전체 파일",
  "동영상",
  "이미지",
  "문서",
  "휴지통",
  "즐겨찾기",
];
export const icons = [FolderIcon, Film, Image, FileText, Trash2, Star];
export const category = (i: Item) =>
  i.mime.startsWith("video/") ? 1 : i.mime.startsWith("image/") ? 2 : 3;
export function size(bytes: number) {
  const scale = Math.min(
    4,
    Math.floor(Math.log(Math.max(bytes, 1)) / Math.log(1024)),
  );
  return (
    +(bytes / 1024 ** scale).toFixed(1) +
    " " +
    ["B", "KiB", "MiB", "GiB", "TiB"][scale]
  );
}
export type Panel =
  | "파일 이동"
  | "키 관리"
  | "업로드"
  | "새 폴더"
  | "폴더 관리"
  | "파일 정보"
  | "원본 열기";
export type View = Item & { display: string };

function folderTrail(tree: Map<string, Folder>, current: string) {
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
  filter: number,
  names: Record<string, string>,
  failed?: ReadonlySet<string>,
  global?: ReturnType<ReturnType<typeof nameIndex>["search"]> & {
    tree?: ReadonlyMap<string, Folder>;
  },
) {
  const trash = filter === 4;
  const folders = activeFolders(data, global?.tree);
  const tree = new Map(folders.map((f) => [f.id, f]));
  const trail = folderTrail(tree, folder);
  const path = (parent: string | null) =>
    ["내 저장소", ...folderTrail(tree, parent ?? "").map((f) => f.name)].join(
      " / ",
    );
  const query = search.trim().toLowerCase();
  const matches = (name: string) => name.toLowerCase().includes(query);
  const dirs: Folder[] = global
    ? filter === 0
      ? global.dirs
      : []
    : trash
      ? data?.folders.filter(
          (f) => f.trashed && (!query || (!unknownName(f) && matches(f.name))),
        ) || []
      : filter === 0
        ? folders.filter(
            (f) =>
              (f.parentId || "") === folder &&
              (!query || (!unknownName(f) && matches(f.name))),
          )
        : [];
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
  const items = candidates.filter(
    (f) =>
      !filter || trash || (filter === 5 ? f.favorite : category(f) === filter),
  );
  return { folders, trail, items, dirs, trash, path };
}
