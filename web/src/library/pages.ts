import { activeAccount } from "../api/http";
import { browse } from "../api/generated/client";
import { snapshotSchema, type Item } from "../api/schemas";

type Cursor = Pick<Item, "modified" | "id">;
export const nextCursor = (files: Item[]) =>
  files.length === 200 ? files.at(-1) : undefined;
export async function loadPage(
  folder: string,
  trash: boolean | undefined,
  cursor?: Cursor,
  signal?: AbortSignal,
) {
  return snapshotSchema.parse(
    await browse(
      {
        folder: folder || undefined,
        trash,
        before: cursor?.modified,
        after: cursor?.id,
      },
      { signal },
    ),
  );
}
export async function* filePages(
  folder: string,
  trash: boolean | undefined,
  signal?: AbortSignal,
) {
  let cursor: Cursor | undefined;
  do {
    signal?.throwIfAborted();
    const { files } = await loadPage(folder, trash, cursor, signal);
    yield files;
    cursor = nextCursor(files);
  } while (cursor);
}

export class StoreChanged extends Error {}

// The unfiltered endpoint includes the entire directory tree on page one.
// Advance with the raw server cursor, even when a page overlaps a prior one.
export async function loadIndex(vaultId: string, signal: AbortSignal) {
  const account = activeAccount();
  async function read(cursor?: Cursor) {
    signal.throwIfAborted();
    const page = await loadPage("", undefined, cursor, signal);
    signal.throwIfAborted();
    if (page.vaultId !== vaultId || activeAccount() !== account)
      throw new StoreChanged("저장소가 변경되었습니다.");
    return page;
  }
  const head = await read();
  const folders = new Map(head.folders.map((f) => [f.id, f]));
  const files = new Map(head.files.map((f) => [f.id, f]));
  const seen = new Set<string>();
  let cursor = nextCursor(head.files);
  while (cursor) {
    const token = cursor.modified + "/" + cursor.id;
    if (seen.has(token)) throw Error("목록을 동기화할 수 없습니다.");
    seen.add(token);
    const page = await read(cursor);
    for (const file of page.files) files.set(file.id, file);
    cursor = nextCursor(page.files);
  }
  return {
    ...head,
    folders: [...folders.values()],
    files: [...files.values()],
  };
}
