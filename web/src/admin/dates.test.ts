import { expect, test } from "vitest";
import { period, rangeProblem, timestamp } from "./dates";

test("usage ranges include both endpoints and end no later than today in UTC", () => {
  expect(rangeProblem(period(366))).toBe("");
  expect(rangeProblem(period(367))).toContain("366일");
  expect(rangeProblem({ from: "2024-02-29", to: "2024-02-28" })).toContain(
    "시작일",
  );
  expect(rangeProblem({ from: "2024-02-29", to: "" })).toContain("모두");
  expect(rangeProblem({ from: "2099-02-01", to: "2099-02-01" })).toContain(
    "UTC",
  );
});

test("admin timestamps use UTC even when the server includes an offset", () => {
  expect(timestamp("2026-04-02T08:45:00+09:00")).toBe("2026-04-01 23:45");
});

test("missing or invalid timestamps do not prevent rendering the admin page", () => {
  for (const value of [null, undefined, "", "invalid", "2026-13-01T12:00:00Z"])
    expect(timestamp(value)).toBe("—");
});
