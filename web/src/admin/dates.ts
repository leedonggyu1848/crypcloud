import type { UsageParams } from "../api/generated/client";
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RANGE_DAYS = 365;
export const date = (back = 0) =>
  new Date(Date.now() - back * DAY_MS).toISOString().slice(0, 10);
export const period = (n: number) => ({ from: date(n - 1), to: date() });

export function timestamp(time?: string | null) {
  if (!time) return "—";
  const value = new Date(time);
  if (Number.isNaN(value.getTime())) return "—";
  return value.toISOString().slice(0, 16).replace("T", " ");
}

export function rangeProblem({ from, to }: UsageParams) {
  if (!from || !to) return "시작일과 종료일을 모두 선택하세요.";
  if (from > to) return "종료일을 시작일과 같거나 이후로 선택하세요.";
  if (to > date()) return "오늘(UTC)까지 조회할 수 있습니다.";
  if (Date.parse(to) - Date.parse(from) > MAX_RANGE_DAYS * DAY_MS)
    return "조회 기간은 최대 366일입니다.";
  return "";
}
