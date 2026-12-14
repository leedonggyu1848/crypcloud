import {
  Lock,
  Folder,
  Film,
  Image,
  FileText,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import type { Item } from "../api/schemas";

export type Section = {
  id: string;
  title: string;
  icon: LucideIcon;
  matches?: (file: Item) => boolean;
  badge?: (file: Item) => string;
};

export const allFiles: Section = {
  id: "all",
  title: "전체 파일",
  icon: Folder,
};
export const trashSection: Section = {
  id: "trash",
  title: "휴지통",
  icon: Trash2,
};
const documentKind = {
  id: "document",
  title: "문서",
  icon: FileText,
  filterTitle: "문서 및 기타",
};
const mediaKinds = [
  { id: "video", title: "동영상", icon: Film, prefix: "video/" },
  { id: "image", title: "이미지", icon: Image, prefix: "image/" },
];
export function category(file: Item) {
  if (file.sealedInfo && file.storedSize === undefined)
    return { id: "locked", title: "잠김", icon: Lock };
  return (
    mediaKinds.find((kind) => file.mime.startsWith(kind.prefix)) ?? documentKind
  );
}
export const kinds = [...mediaKinds, documentKind].map((kind) => ({
  ...kind,
  filterTitle: "filterTitle" in kind ? kind.filterTitle : kind.title,
  matches: (file: Item) => category(file).id === kind.id,
}));

export function buildSections(extra: Section[]): Section[] {
  const result = [allFiles, ...kinds, trashSection, ...extra];
  const ids = new Set<string>();
  for (const section of result) {
    if (!section.id || ids.has(section.id))
      throw Error("Invalid section ID: " + section.id);
    ids.add(section.id);
  }
  return result;
}

const extensions = import.meta.glob<Section>("./features/*/section.ts", {
  eager: true,
  import: "default",
});
export const sections = buildSections(Object.values(extensions));
const badges = sections.flatMap((s) => (s.badge ? [s.badge] : []));
export function fileBadges(file: Item) {
  return badges.map((badge) => badge(file)).join("");
}
