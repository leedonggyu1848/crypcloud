import type { Item } from "../api/schemas";
import { keys } from "../vault/keys";

function scoped(name: string) {
  return name.startsWith("d1.") || name.startsWith("u1.");
}

export function nameKey(file: Item) {
  return scoped(file.name)
    ? JSON.stringify([
        file.id,
        file.metadataId,
        file.metadataRevision,
        file.name,
      ])
    : file.name;
}

export async function openNames(
  files: Item[],
  active: () => boolean,
  cache = new Map<string, string>(),
) {
  const names = new Map<string, string>();
  const pending = new Map<string, Item>();
  for (const file of files) {
    if (file.mode !== "ENCRYPTED") continue;
    const key = nameKey(file);
    const value = cache.get(key);
    if (value !== undefined) names.set(key, value);
    else pending.set(key, file);
  }
  const queue = [...pending];
  const failed = new Set<string>();
  while (queue.length) {
    if (!active()) return undefined;
    await Promise.all(
      queue.splice(-32).map(async ([key, file]) => {
        try {
          names.set(
            key,
            scoped(file.name)
              ? await keys().openDisplay(
                  file.id,
                  file.metadataRevision ?? 0,
                  file.name,
                )
              : await keys().open("name", file.name),
          );
        } catch {
          failed.add(key);
        }
      }),
    );
  }
  return active() ? { names, failed } : undefined;
}
