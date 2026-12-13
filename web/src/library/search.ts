import type { Item } from "../api/schemas";
import { category } from "./library";

export const emptyFilters = {
  kind: "",
  mode: "",
  min: "",
  max: "",
  since: "",
  until: "",
};
export type Filters = typeof emptyFilters;

// Calendar dates are local, including the whole end date across DST changes.
function midnight(value: string, next = false) {
  const date = new Date(value + "T00:00:00");
  if (next) date.setDate(date.getDate() + 1);
  return date.getTime();
}

export function filePredicate(filters: Filters) {
  const { kind, mode, min, max, since, until } = filters;
  const start = since && midnight(since);
  const end = until && midnight(until, true);
  return (file: Item) =>
    (!kind || category(file) === Number(kind)) &&
    (!mode || file.mode === mode) &&
    file.size >= Number(min) &&
    (!max || file.size <= Number(max)) &&
    (start === "" || Date.parse(file.modified) >= start) &&
    (end === "" || Date.parse(file.modified) < end);
}
