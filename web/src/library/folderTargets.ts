import type { Folder } from "../api/schemas";

export function folderTargets(folders: Folder[], moving?: Folder) {
  if (!moving) return folders;
  const children = new Map<string, string[]>();
  for (const folder of folders) {
    if (!folder.parentId) continue;
    const ids = children.get(folder.parentId) ?? [];
    ids.push(folder.id);
    children.set(folder.parentId, ids);
  }
  const excluded = new Set([moving.id]);
  for (const id of excluded) {
    for (const child of children.get(id) ?? []) excluded.add(child);
  }
  return folders.filter((f) => !excluded.has(f.id));
}
