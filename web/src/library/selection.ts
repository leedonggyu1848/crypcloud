import type { Folder } from "../api/schemas";
import type { View } from "./library";

type Listing = {
  items: readonly View[];
  dirs?: readonly Folder[];
  trash?: boolean;
};

export function fileKey(file: Pick<View, "id">) {
  return file.id;
}

export function folderKey(folder: Folder) {
  return "folder:" + folder.id;
}

function selectableFolders({ trash, dirs }: Listing) {
  return trash && dirs ? dirs : [];
}

export function selectableKeys(listing: Listing) {
  const keys = listing.items.map(fileKey);
  for (const folder of selectableFolders(listing)) keys.push(folderKey(folder));
  return keys;
}

export function visibleSelection(
  listing: Listing & { selected: ReadonlySet<string> },
) {
  const { items, selected } = listing;
  const files = items.filter((file) => selected.has(fileKey(file)));
  const folders = selectableFolders(listing).filter((dir) =>
    selected.has(folderKey(dir)),
  );
  const count = files.length + folders.length;
  return { files, folders, count, hidden: selected.size - count };
}

export function toggleSelection(selected: ReadonlySet<string>, key: string) {
  const next = new Set(selected);
  if (!next.delete(key)) next.add(key);
  return next;
}
