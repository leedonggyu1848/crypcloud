import {
  folderChange,
  siblings,
  unknownName,
  folderTitle,
  FolderNameError,
} from "./folderNames";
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
      .filter((f) => !f.trashed && !unknownName(f))
      .map((f) => [(f.parentId || "") + "/" + f.name, f.id]),
  );
}

export function folderResolver(
  root: string,
  folders: Folder[],
  protect = false,
) {
  // Serialize path creation so each comparison sees earlier siblings in this batch.
  const tree = [...folders];
  let tail = Promise.resolve();
  async function resolve(file: File, signal: AbortSignal) {
    let parent = root;
    for (const name of folderPath(file)) {
      signal.throwIfAborted();
      const found = importTarget(tree, parent, name, protect);
      if (found) {
        parent = found.id;
        continue;
      }
      const change = await folderChange(
        tree,
        parent || undefined,
        name,
        protect,
      );
      const created = await createFolder(change, { signal });
      parent = created.id!;
      tree.push({
        id: parent,
        name,
        parentId: change.parentId ?? null,
        revision: created.revision ?? 0,
        trashed: false,
        sealedName: change.sealedName,
        nameState: "opened",
      });
    }
    return parent || undefined;
  }
  return (file: File, signal: AbortSignal) => {
    const result = tail.then(() => resolve(file, signal));
    tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
}

function importTarget(
  tree: Folder[],
  parent: string,
  name: string,
  protect: boolean,
) {
  const matches = siblings(tree, parent).filter((f) => f.name === name);
  if (matches.length > 1) throw Error("동일한 폴더명을 먼저 변경하세요.");
  const found = matches[0];
  if (found && protect && !found.sealedName)
    throw Error("같은 이름의 일반 폴더를 먼저 암호화하거나 이름을 변경하세요.");
  return found;
}

// Check every existing prefix before any batch worker can create a folder
// or upload a file. Below a new prefix there are no siblings to compare.
export function importProblem(
  root: string,
  folders: Folder[],
  files: File[],
  protect: boolean,
) {
  const checked = new Map<string, string | undefined>();
  function check(file: File) {
    let parent: string | undefined = root;
    for (const part of folderPath(file)) {
      const name = folderTitle(part);
      if (parent === undefined) continue;
      const key: string = parent + "/" + name;
      if (!checked.has(key))
        checked.set(key, importTarget(folders, parent, name, protect)?.id);
      parent = checked.get(key);
    }
  }
  try {
    files.forEach(check);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return {
      message: error.message,
      unlock: error instanceof FolderNameError && error.unlock,
    };
  }
  return undefined;
}
