import { infoLocked } from "../../library";
import type { Item } from "../../../api/schemas";
import { category, kinds } from "../../sections";

// Calendar dates are local, including the whole end date across DST changes.
function midnight(value: string, next = false) {
  const date = new Date(value + "T00:00:00");
  if (next) date.setDate(date.getDate() + 1);
  return date.getTime();
}

type Criterion = {
  id: string;
  label: string;
  input: "number" | "date" | { id: string; label: string }[];
  compile: (value: string) => (file: Item) => boolean;
};

export const criteria = [
  {
    id: "kind",
    label: "유형",
    input: kinds.map(({ id, filterTitle }) => ({ id, label: filterTitle })),
    compile: (value) => (file) => category(file).id === value,
  },
  {
    id: "mode",
    label: "보호",
    input: [
      { id: "ENCRYPTED", label: "암호화" },
      { id: "PLAIN", label: "일반" },
    ],
    compile: (value) => (file) => file.mode === value,
  },
  {
    id: "min",
    label: "최소 크기 (B)",
    input: "number",
    compile: (value) => (file) =>
      !infoLocked(file) && file.size >= Number(value),
  },
  {
    id: "max",
    label: "최대 크기 (B)",
    input: "number",
    compile: (value) => (file) =>
      !infoLocked(file) && file.size <= Number(value),
  },
  {
    id: "since",
    label: "수정 시작일",
    input: "date",
    compile: (value) => {
      const start = midnight(value);
      return (file) => Date.parse(file.modified) >= start;
    },
  },
  {
    id: "until",
    label: "수정 종료일",
    input: "date",
    compile: (value) => {
      const end = midnight(value, true);
      return (file) => Date.parse(file.modified) < end;
    },
  },
] satisfies Criterion[];

export type Filters = Record<string, string>;
export const emptyFilters: Filters = Object.fromEntries(
  criteria.map(({ id }) => [id, ""]),
);

export function filePredicate(filters: Filters) {
  const tests = criteria.flatMap(({ id, compile }) => {
    const value = filters[id];
    return value ? [compile(value)] : [];
  });
  return (file: Item) => tests.every((matches) => matches(file));
}
