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
    label: "암호화",
    input: [
      { id: "ENCRYPTED", label: "암호화" },
      { id: "PLAIN", label: "비암호화" },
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

function sizeProblem(filters: Filters) {
  const { min, max } = filters;
  const invalid = ["min", "max"].filter((key) => {
    const value = filters[key];
    return value && (!Number.isSafeInteger(Number(value)) || Number(value) < 0);
  });
  if (invalid.length)
    return { fields: invalid, message: "크기는 0 이상의 정수로 입력하세요." };
  if (min && max && Number(min) > Number(max))
    return {
      fields: ["min", "max"],
      message: "최대 크기를 최소 크기 이상으로 입력하세요.",
    };
  return undefined;
}

export function filterProblem(filters: Filters) {
  const size = sizeProblem(filters);
  const { since, until } = filters;
  if (!since || !until || since <= until) return size;
  const message = "수정 종료일을 시작일과 같거나 이후로 선택하세요.";
  return {
    fields: [...(size?.fields ?? []), "since", "until"],
    message: size ? size.message + " " + message : message,
  };
}

export function compileFilters(filters: Filters) {
  const problem = filterProblem(filters);
  const tests = criteria.flatMap(({ id, compile }) => {
    const value = filters[id];
    return value && !problem?.fields.includes(id) ? [compile(value)] : [];
  });
  return {
    problem,
    matches: tests.length
      ? (file: Item) => tests.every((test) => test(file))
      : undefined,
  };
}
