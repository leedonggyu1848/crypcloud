import { createFolder } from "../api/generated/client";
import type { Folder } from "../api/schemas";

export function folderPath(file: File) {
  return (file.webkitRelativePath || "")
    .split("/")
    .slice(0, -1)
    .map((raw) => raw.trim().normalize());
}

export function folderIndex(folders: Folder[]) {
  return new Map(
    folders
      .filter((f) => !f.trashed)
      .map((f) => [(f.parentId || "") + "/" + f.name, f.id]),
  );
}

export function folderResolver(root: string, folders: Folder[]) {
  const existing: Map<string, string | Promise<string>> = folderIndex(folders);
  return async (file: File, signal: AbortSignal) => {
    let parent = root;
    for (const name of folderPath(file)) {
      const key = parent + "/" + name;
      if (!existing.has(key)) {
        const folder = createFolder(
          { name, parentId: parent || undefined },
          { signal },
        );
        existing.set(
          key,
          folder.then((value) => value.id!),
        );
      }
      parent = await existing.get(key)!;
    }
    return parent || undefined;
  };
}
