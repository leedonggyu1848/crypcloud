import { defaults, order, fileFilters, filePredicate } from "./indexView";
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
  "키 관리" | "업로드" | "새 폴더" | "폴더 관리" | "파일 정보" | "원본 열기";
export type View = Item & { display: string };

function folderTrail(folders: Folder[], current: string) {
  if (!current) return [];
  const remaining = new Map(folders.map((folder) => [folder.id, folder]));
  const trail: Folder[] = [];
  let node = remaining.get(current);
  while (node) {
    trail.push(node);
    // Consume each folder once, even if a stale parent link forms a cycle.
    remaining.delete(node.id);
    node = node.parentId ? remaining.get(node.parentId) : undefined;
  }
  return trail.toReversed();
}

export function visibleEntries(
  data: Library | undefined,
  folder: string,
  search: string,
  filter: number,
  names: Record<string, string>,
  failed?: ReadonlySet<string>,
  options = defaults,
) {
  const trash = filter === 4;
  const folders = data?.folders.filter((f) => !f.trashed) || [];
  const trail = folderTrail(folders, folder);
  const query = search.trim().toLowerCase();
  const matches = (name: string) => name.toLowerCase().includes(query);
  const dirs = fileFilters(options)
    ? []
    : trash
      ? data?.folders.filter((f) => f.trashed && matches(f.name)) || []
      : filter === 0
        ? folders.filter(
            (f) =>
              (options.global || (f.parentId || "") === folder) &&
              matches(f.name),
          )
        : [];
  const items = (data?.files || [])
    .filter((f) =>
      trash
        ? !!f.trashed
        : !f.trashed && (options.global || (f.folderId || "") === folder),
    )
    .filter(filePredicate(options))
    .map((f) => ({
      ...f,
      display:
        f.mode === "PLAIN"
          ? f.name
          : failed?.has(f.name)
            ? "파일명 인증 실패"
            : Object.hasOwn(names, f.name)
              ? names[f.name]!
              : "암호화된 파일",
    }))
    .filter(
      (f) =>
        (!filter ||
          trash ||
          (filter === 5 ? f.favorite : category(f) === filter)) &&
        (!options.kind || category(f) === Number(options.kind)) &&
        (!query ||
          f.mode === "PLAIN" ||
          failed?.has(f.name) ||
          Object.hasOwn(names, f.name)) &&
        matches(f.display),
    );
  order(items, dirs, options, names);
  return { folders, trail, items, dirs, trash };
}
