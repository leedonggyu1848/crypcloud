import { expect, test } from "vitest";
import { emptyFilters, filePredicate, filterProblem } from "./search";
import type { Item } from "../../../api/schemas";

test("combine inclusive local modification days, byte bounds, type and protection", () => {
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
  const matches = filePredicate({
    kind: "image",
    mode: "PLAIN",
    min: "64",
    max: "65",
    since: "2026-04-01",
    until: "2026-04-02",
  });
  expect(matches(file)).toBe(true);
  expect(
    matches({ ...file, size: 65, modified: "2026-04-02T23:59:59.999" }),
  ).toBe(true);
  for (const patch of [
    { mime: "text/plain" },
    { mode: "ENCRYPTED" as const },
    { size: 63 },
    { size: 66 },
    { modified: "2026-03-31T23:59:59" },
    { modified: "2026-04-03T00:00:00" },
  ]) {
    expect(matches({ ...file, ...patch })).toBe(false);
    expect(filePredicate(emptyFilters)({ ...file, ...patch })).toBe(true);
  }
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
