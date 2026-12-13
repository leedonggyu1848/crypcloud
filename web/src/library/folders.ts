import { createFolder } from "../api/generated/client";
import type { Folder } from "../api/schemas";

export function folderResolver(root: string, folders: Folder[]) {
  const existing = new Map<string, string | Promise<string>>(
    folders.map((f) => [(f.parentId || "") + "/" + f.name, f.id]),
  );
  return async (file: File, signal: AbortSignal) => {
    let parent = root;
    for (const raw of file.webkitRelativePath.split("/").slice(0, -1)) {
      const name = raw.trim().normalize();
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
