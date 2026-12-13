import { nameKey } from "./names";
import { folderOrder, unknownName } from "./folderNames";
import type { Library, Folder, Item } from "../api/schemas";

const collator = new Intl.Collator("ko", { numeric: true });
const tie = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function nameIndex(
  account: string,
  data: Pick<Library, "vaultId" | "folders" | "files">,
  names: ReadonlyMap<string, string>,
  failed: ReadonlySet<string>,
) {
  const files = new Map<string, Item>();
  const folders = new Map<string, Folder>();
  for (const file of data.files) files.set(file.id, file);
  for (const folder of data.folders) folders.set(folder.id, folder);
  const display = (file: Item) =>
    file.mode === "PLAIN" ? file.name : names.get(nameKey(file));
  function search(text: string, descending = false, trash = false) {
    const query = text.trim().toLowerCase();
    const sign = descending ? -1 : 1;
    const matches = (name: string) => name.toLowerCase().includes(query);
    const dirs = [...folders.values()].filter(
      (f) =>
        f.trashed === trash && (!query || (!unknownName(f) && matches(f.name))),
    );
    dirs.sort(folderOrder(descending));
    const items = [];
    for (const file of files.values()) {
      if (!!file.trashed !== trash) continue;
      const name = display(file);
      if (query && (name === undefined || !matches(name))) continue;
      items.push({
        file,
        name,
        failed: file.mode === "ENCRYPTED" && failed.has(nameKey(file)),
      });
    }
    items.sort(
      (a, b) =>
        Number(a.name === undefined) - Number(b.name === undefined) ||
        sign * collator.compare(a.name ?? "", b.name ?? "") ||
        tie(a.file.id, b.file.id),
    );
    return { dirs, items };
  }
  return { account, vaultId: data.vaultId, files, folders, search };
}
