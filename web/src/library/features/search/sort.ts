import { nameKey } from "../../names";
import { infoLocked, type View } from "../../library";

export type Sort = { field: "modified" | "size" | "name"; ascending: boolean };
const collator = new Intl.Collator("ko", { numeric: true });

// PostgreSQL cursors distinguish microseconds within a JavaScript millisecond.
function modified(value: string) {
  const fraction = value.match(/\.(\d+)/)?.[1] ?? "";
  return Date.parse(value) * 1000 + Number(fraction.padEnd(6, "0").slice(3, 6));
}

export function sortFiles(
  files: View[],
  { field, ascending }: Sort,
  names: Record<string, string>,
) {
  const key = (file: View) => {
    if (field === "size") return infoLocked(file) ? undefined : file.size;
    if (field === "modified") return modified(file.modified);
    return file.mode === "PLAIN" || Object.hasOwn(names, nameKey(file))
      ? file.display
      : undefined;
  };
  const sign = ascending ? 1 : -1;
  return files
    .map((file) => ({ file, value: key(file) }))
    .toSorted((a, b) => {
      const tie = a.file.id < b.file.id ? -1 : a.file.id > b.file.id ? 1 : 0;
      if (a.value === undefined || b.value === undefined)
        return (
          Number(a.value === undefined) - Number(b.value === undefined) || tie
        );
      const order =
        typeof a.value === "number" && typeof b.value === "number"
          ? a.value - b.value
          : collator.compare(String(a.value), String(b.value));
      return sign * order || tie;
    })
    .map((row) => row.file);
}
