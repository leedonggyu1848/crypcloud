import { keys } from "../vault/keys";
import type { Folder } from "../api/schemas";
import {
  restoreFolder,
  updateFolder,
  type DirectoryChange,
} from "../api/generated/client";

export const unknownName = (f: Folder) =>
  !!f.sealedName && f.nameState !== "opened";
const collator = new Intl.Collator("ko", { numeric: true });
export function folderOrder(descending: boolean) {
  return (a: Folder, b: Folder) => {
    const unavailable = Number(unknownName(a)) - Number(unknownName(b));
    const order = unknownName(a) ? 0 : collator.compare(a.name, b.name);
    return (
      unavailable || (descending ? -order : order) || a.id.localeCompare(b.id)
    );
  };
}
export class FolderNameError extends Error {
  readonly unlock: boolean;
  constructor(reason: "locked" | "pending" | "failed") {
    super(
      {
        locked: "같은 위치의 폴더명을 비교하려면 키 잠금을 해제하세요.",
        pending: "폴더명을 확인하고 있습니다. 잠시 후 다시 시도하세요.",
        failed: "폴더명 인증에 실패했습니다. 키 파일과 폴더 목록을 확인하세요.",
      }[reason],
    );
    this.unlock = reason === "locked";
  }
}

function cacheKey(f: Folder) {
  return f.id + "/" + f.sealedName;
}

export async function openFolders(
  folders: Folder[],
  active: () => boolean,
  cache?: Map<string, string>,
) {
  const names = new Map<string, string>();
  const queue = folders.filter((f) => f.sealedName);
  while (queue.length && active()) {
    await Promise.all(
      queue.splice(-32).map(async (f) => {
        const key = cacheKey(f);
        try {
          names.set(
            key,
            cache?.get(key) ?? (await keys().openFolder(f.sealedName!)),
          );
        } catch {
          // Never substitute a fallback label into a write or a search.
        }
      }),
    );
  }
  return names;
}

export function displayFolders(
  folders: Folder[],
  names: Map<string, string>,
  pending = false,
): Folder[] {
  return folders.map((f) => {
    if (!f.sealedName) return f;
    const name = names.get(cacheKey(f));
    return name === undefined
      ? {
          ...f,
          nameState: pending ? "pending" : "failed",
          name:
            (pending ? "폴더명 확인 중 " : "폴더명 인증 실패 ") +
            f.id.slice(0, 8),
        }
      : { ...f, name, nameState: "opened" };
  });
}

export function siblings(
  folders: Folder[],
  parent: string | undefined,
  current?: Folder,
) {
  const others = folders.filter(
    (f) =>
      !f.trashed &&
      (f.parentId || "") === (parent || "") &&
      f.id !== current?.id,
  );
  const blocked =
    current && unknownName(current) ? current : others.find(unknownName);
  if (blocked && blocked.nameState !== "opened")
    throw new FolderNameError(blocked.nameState ?? "locked");
  return others;
}

export async function folderChange(
  folders: Folder[],
  parentId: string | undefined,
  raw: string,
  protect: boolean,
  current?: Folder,
): Promise<DirectoryChange> {
  const name = folderTitle(raw);
  const others = siblings(folders, parentId, current);
  if (others.some((f) => f.name === name))
    throw Error("같은 위치에 동일한 폴더명이 있습니다.");
  const change: DirectoryChange = { parentId, revision: current?.revision };
  if (protect || others.some((f) => f.sealedName))
    change.siblings = Object.fromEntries(others.map((f) => [f.id, f.revision]));
  if (protect)
    change.sealedName =
      current?.sealedName && current.name === name
        ? current.sealedName
        : await keys().sealFolder(name);
  else change.name = name;
  return change;
}

export async function restoreDirectory(
  f: Folder,
  folders: Folder[],
  signal: AbortSignal,
) {
  const parent = f.parentId ?? undefined;
  const taken = new Set(siblings(folders, parent, f).map((o) => o.name));
  let name = f.name;
  for (let i = 1; taken.has(name); i++)
    name =
      f.name.slice(0, 225).replace(/[\uD800-\uDBFF]$/, "") +
      " (복원 " +
      i +
      ")";
  const change = await folderChange(folders, parent, name, !!f.sealedName, f);
  return restoreFolder(f.id, { revision: f.revision }, change, { signal });
}

export async function convertFolders(
  folders: Folder[],
  signal: AbortSignal,
  progress: (value: number) => void,
) {
  const tree = [...folders];
  const plain = tree.filter((f) => !f.trashed && !f.sealedName);
  let done = 0;
  try {
    for (const f of plain) {
      signal.throwIfAborted();
      const change = await folderChange(
        tree,
        f.parentId ?? undefined,
        f.name,
        true,
        f,
      );
      const result = await updateFolder(f.id, change, { signal });
      if (!result.sealedName || result.revision === undefined) throw Error();
      tree[tree.indexOf(f)] = {
        ...f,
        nameState: "opened",
        sealedName: result.sealedName,
        revision: result.revision,
      };
      progress(++done / plain.length);
    }
  } catch {
    throw Error(
      `폴더명 전환 중단 · ${done}/${plain.length}개 완료 확인. 키와 목록을 확인한 뒤 남은 일반 폴더명 전환을 다시 실행하세요.`,
    );
  }
}

export function folderTitle(raw: string) {
  const name = raw.trim().normalize();
  if (
    !name ||
    name.length > 255 ||
    [".", ".."].includes(name) ||
    /[\\/]/.test(name)
  )
    throw Error("올바른 폴더명을 입력하세요.");
  return name;
}
