import { trashBatch } from "../api/generated/client";
import type { Item } from "../api/schemas";
import { filePages } from "./pages";

type Entry = Pick<Item, "id" | "revision">;

// An aborted request may already have committed. Read both states independently
// of the cancelled signal, including restored files in different folders.
async function reconcile(entries: Entry[], restore: boolean) {
  const pending = new Set(entries.map((f) => f.id));
  const remaining: Entry[] = [];
  for await (const files of filePages("", undefined)) {
    for (const file of files) {
      if (pending.delete(file.id) && !!file.trashed === restore)
        remaining.push({ id: file.id, revision: file.revision });
    }
    if (!pending.size) break;
  }
  return { remaining, unknown: pending.size };
}

export async function changeTrash(
  batch: Entry[],
  restore: boolean,
  signal: AbortSignal,
) {
  let done = 0;
  while (done < batch.length) {
    const group = batch
      .slice(done, done + 500)
      .map(({ id, revision }) => ({ id, revision }));
    if (signal.aborted) return { remaining: batch.slice(done), unknown: 0 };
    try {
      await trashBatch(group, { restore }, { signal });
      done += group.length;
    } catch {
      const result = await reconcile(group, restore).catch(() => ({
        remaining: [],
        unknown: group.length,
      }));
      return {
        remaining: [...result.remaining, ...batch.slice(done + group.length)],
        unknown: result.unknown,
      };
    }
  }
  return undefined;
}
