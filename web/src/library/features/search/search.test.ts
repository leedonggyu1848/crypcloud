import { expect, test } from "vitest";
import { compileFilters, emptyFilters, filterProblem } from "./search";
import type { Item } from "../../../api/schemas";

const file: Item = {
  id: "file",
  version: "version",
  folderId: null,
  name: "photo",
  mode: "PLAIN",
  mime: "image/png",
  revision: 0,
  size: 64,
  modified: "2026-04-01T00:00:00",
  trashed: null,
  thumbnail: false,
  playback: null,
  favorite: false,
};

test("combine inclusive local modification days, byte bounds, type and protection", () => {
  const { matches } = compileFilters({
    kind: "image",
    mode: "PLAIN",
    min: "64",
    max: "65",
    since: "2026-04-01",
    until: "2026-04-02",
  });
  expect(matches?.(file)).toBe(true);
  expect(
    matches?.({ ...file, size: 65, modified: "2026-04-02T23:59:59.999" }),
  ).toBe(true);
  for (const patch of [
    { mime: "text/plain" },
    { mode: "ENCRYPTED" as const },
    { size: 63 },
    { size: 66 },
    { modified: "2026-03-31T23:59:59" },
    { modified: "2026-04-03T00:00:00" },
  ]) {
    expect(matches?.({ ...file, ...patch })).toBe(false);
  }
  expect(compileFilters(emptyFilters).matches).toBeUndefined();
});

test("invalid ranges are omitted without losing unrelated valid filters", () => {
  const filters = {
    min: "100",
    max: "20",
    since: "2026-01-02",
    until: "2026-01-01",
  };
  expect(compileFilters(filters).matches).toBeUndefined();
  const { matches, problem } = compileFilters({ ...filters, mode: "PLAIN" });
  expect(problem?.fields).toEqual(["min", "max", "since", "until"]);
  expect(problem?.message).toContain("최대 크기");
  expect(problem?.message).toContain("수정 종료일");
  expect(matches?.(file)).toBe(true);
  expect(matches?.({ ...file, mode: "ENCRYPTED" })).toBe(false);
  expect(compileFilters({ min: "-1" }).matches).toBeUndefined();
  const validMax = compileFilters({ min: "-1", max: "0" }).matches;
  expect(validMax?.({ ...file, size: 0 })).toBe(true);
  expect(validMax?.({ ...file, size: 1 })).toBe(false);
});

test("range errors distinguish impossible filters from an empty result", () => {
  expect(
    filterProblem({
      min: "0",
      max: "0",
      since: "2026-01-01",
      until: "2026-01-01",
    }),
  ).toBeUndefined();
  expect(filterProblem({ min: "-1" })?.fields).toEqual(["min"]);
  expect(filterProblem({ max: "1.5" })?.message).toContain("정수");
  expect(filterProblem({ min: "100", max: "20" })?.fields).toEqual([
    "min",
    "max",
  ]);
  expect(
    filterProblem({ since: "2026-01-02", until: "2026-01-01" })?.message,
  ).toContain("종료일");
});
