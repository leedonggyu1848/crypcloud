import type { Item } from "../api/schemas";
import { keys } from "../vault/keys";

export async function openNames(
  files: Item[],
  active: () => boolean,
  cache = new Map<string, string>(),
) {
  const names = new Map<string, string>();
  const pending = new Set<string>();
  for (const file of files) {
    if (file.mode !== "ENCRYPTED") continue;
    const value = cache.get(file.name);
    if (value !== undefined) names.set(file.name, value);
    else pending.add(file.name);
  }
  const queue = [...pending];
  const failed = new Set<string>();
  while (queue.length) {
    if (!active()) return undefined;
    await Promise.all(
      queue.splice(-32).map(async (name) => {
        try {
          names.set(name, await keys().open("name", name));
        } catch {
          failed.add(name);
        }
      }),
    );
  }
  return active() ? { names, failed } : undefined;
}
