import { activeAccount } from "../api/http";
import { browse } from "../api/generated/client";
import { snapshotSchema, type Item } from "../api/schemas";
import { MetadataConflict } from "../shared/highWater";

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
  let head = await read();
  for (let attempt = 0; attempt < 2; attempt++) {
    const snapshot = await walk(head, read);
    if (!nextCursor(head.files)) return snapshot;
    // A write can move a previously unseen row ahead of the cursor. Reuse
    // the verification page for one retry, then fail instead of spinning.
    const check = await read();
    if (sameHead(head, check)) return snapshot;
    head = check;
  }
  throw Error("목록이 변경되었습니다. 다시 동기화하세요.");
}

type Page = Awaited<ReturnType<typeof loadPage>>;
function sameStamp(file: Item, other: Item) {
  return (
    file.revision === other.revision &&
    file.version === other.version &&
    file.mode === other.mode &&
    file.metadataId === other.metadataId &&
    file.metadataRevision === other.metadataRevision &&
    file.name === other.name
  );
}

// Allow identical cursor overlap. Never hide inconsistent copies in a Map.
export function appendFiles(files: Map<string, Item>, rows: Item[]) {
  for (const row of rows) {
    const prior = files.get(row.id);
    if (prior && !sameStamp(prior, row)) return false;
    files.set(row.id, row);
  }
  return true;
}

function sameHead(a: Page, b: Page) {
  return (
    a.files.length === b.files.length &&
    a.files.every((file, i) => {
      const other = b.files[i]!;
      return (
        file.id === other.id &&
        file.modified === other.modified &&
        sameStamp(file, other)
      );
    }) &&
    a.folders.length === b.folders.length &&
    sameFolders(a, b)
  );
}
function sameFolders(a: Page, b: Page) {
  const revisions = new Map(a.folders.map((f) => [f.id, f.revision]));
  return b.folders.every((f) => revisions.get(f.id) === f.revision);
}
async function walk(head: Page, read: (cursor: Cursor) => Promise<Page>) {
  const folders = new Map(head.folders.map((f) => [f.id, f]));
  const files = new Map<string, Item>();
  if (!appendFiles(files, head.files)) throw new MetadataConflict();
  const seen = new Set<string>();
  let cursor = nextCursor(head.files);
  while (cursor) {
    const token = cursor.modified + "/" + cursor.id;
    if (seen.has(token)) throw Error("목록을 동기화할 수 없습니다.");
    seen.add(token);
    const page = await read(cursor);
    if (!appendFiles(files, page.files)) throw new MetadataConflict();
    cursor = nextCursor(page.files);
  }
  return {
    ...head,
    folders: [...folders.values()],
    files: [...files.values()],
  };
}
