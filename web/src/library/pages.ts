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
