import type { Folder, Item } from "../api/schemas";
import type { View } from "./library";
export const defaults = {
  global: false,
  sort: "modified",
  ascending: false,
  mode: "",
  min: "",
  max: "",
  since: "",
  until: "",
  kind: "",
};
export type Options = typeof defaults;
export function fileFilters(o: Options) {
  return !!(o.mode || o.min || o.max || o.since || o.until || o.kind);
}
function day(value: string, next = false) {
  const date = new Date(value + "T00:00:00");
  if (next) date.setDate(date.getDate() + 1);
  return date.getTime();
}
export function filePredicate(o: Options) {
  const start = o.since ? day(o.since) : -Infinity,
    end = o.until ? day(o.until, true) : Infinity;
  return (f: Item) =>
    (!o.mode || f.mode === o.mode) &&
    f.size >= Number(o.min) &&
    (!o.max || f.size <= Number(o.max)) &&
    (!o.since || Date.parse(f.modified) >= start) &&
    (!o.until || Date.parse(f.modified) < end);
}
const collator = new Intl.Collator("ko", { numeric: true });
const tie = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
function fraction(value: string) {
  return (value.match(/\.(\d+)/)?.[1] ?? "").padEnd(9, "0");
}
export function order(
  items: View[],
  dirs: Folder[],
  o: Options,
  names: Record<string, string>,
) {
  const sign = o.ascending ? 1 : -1;
  const hidden = (f: View) =>
    Number(f.mode === "ENCRYPTED" && !Object.hasOwn(names, f.name));
  if (o.sort === "name") {
    dirs.sort(
      (a, b) => sign * collator.compare(a.name, b.name) || tie(a.id, b.id),
    );
    items.sort(
      (a, b) =>
        hidden(a) - hidden(b) ||
        sign * collator.compare(a.display, b.display) ||
        tie(a.id, b.id),
    );
  } else if (o.sort === "size") {
    items.sort((a, b) => sign * (a.size - b.size) || tie(a.id, b.id));
  } else if (o.ascending) {
    // Server order is descending at microsecond precision, then ascending UUID.
    items.sort(
      (a, b) =>
        Date.parse(a.modified) - Date.parse(b.modified) ||
        tie(fraction(a.modified), fraction(b.modified)) ||
        tie(a.id, b.id),
    );
  }
}
export function paths(folders: Folder[]) {
  const tree = new Map(folders.map((f) => [f.id, f]));
  return (parent: string | null) => {
    const parts: string[] = [];
    let node = tree.get(parent ?? "");
    while (node && parts.length < tree.size) {
      parts.push(node.name);
      node = tree.get(node.parentId ?? "");
    }
    return ["내 저장소", ...parts.toReversed()].join(" / ");
  };
}
