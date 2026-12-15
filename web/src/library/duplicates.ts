import type { Folder } from "../api/schemas";
import { folderIndex, folderPath } from "./folders";
import { filePages } from "./pages";
import { openNames } from "./names";

function targets(files: File[], root: string, folders: Folder[]) {
  const existing = folderIndex(folders);
  const groups = new Map<string, Set<string>>();
  for (const file of files) {
    let target: string | undefined = root;
    for (const name of folderPath(file)) {
      target = existing.get(target + "/" + name);
      if (!target) break;
    }
    if (target === undefined) continue;
    const names = groups.get(target) ?? new Set<string>();
    names.add(file.name);
    groups.set(target, names);
  }
  return groups;
}

export async function hasDuplicate(
  files: File[],
  root: string,
  folders: Folder[],
  opened: boolean,
  signal: AbortSignal,
) {
  const paths = new Set(
    files.map((file) => file.webkitRelativePath || file.name),
  );
  if (paths.size < files.length) return true;
  for (const [folder, names] of targets(files, root, folders)) {
    for await (const page of filePages(folder, false, signal)) {
      const local = page.filter(
        (f) => !f.trashed && (f.folderId || "") === folder,
      );
      if (local.some((f) => f.mode === "PLAIN" && names.has(f.name)))
        return true;
      if (!opened) continue;
      const result = await openNames(local, () => !signal.aborted);
      if (result && [...result.names.values()].some((name) => names.has(name)))
        return true;
    }
  }
  return false;
}
