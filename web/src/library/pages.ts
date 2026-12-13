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

// Build a complete snapshot before publishing global results. Keep names sealed
// in the query cache and never pass search text or local sort keys to browse.
export async function loadIndex(signal: AbortSignal) {
  const head = await loadPage("", undefined, undefined, signal);
  const files = new Map(head.files.map((f) => [f.id, f]));
  let cursor = nextCursor(head.files);
  while (cursor) {
    signal.throwIfAborted();
    const page = await loadPage("", undefined, cursor, signal);
    if (page.vaultId !== head.vaultId) throw Error("저장소가 변경되었습니다.");
    for (const file of page.files) files.set(file.id, file);
    cursor = nextCursor(page.files);
  }
  return { ...head, files: [...files.values()] };
}
