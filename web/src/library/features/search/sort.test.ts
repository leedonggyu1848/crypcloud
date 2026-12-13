import { expect, test } from "vitest";
import { sortFiles } from "./sort";
import type { View } from "../../library";

const file: View = {
  id: "b",
  display: "file2",
  name: "file2",
  mode: "PLAIN",
  version: "v",
  revision: 4,
  folderId: null,
  size: 2,
  mime: "text/plain",
  modified: "2026-01-01T00:00:00.123456Z",
  thumbnail: false,
  favorite: false,
  trashed: null,
  playback: null,
};
const ids = (files: View[]) => files.map((f) => f.id);

test("direction changes preserve ascending IDs on ties and microsecond cursor precision", () => {
  const files = [
    file,
    {
      ...file,
      id: "c",
      size: 10,
      display: "file10",
      modified: "2026-01-01T00:00:00.123457Z",
    },
    { ...file, id: "a" },
  ];
  for (const field of ["name", "size", "modified"] as const) {
    expect(ids(sortFiles(files, { field, ascending: true }, {}))).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(ids(sortFiles(files, { field, ascending: false }, {}))).toEqual([
      "c",
      "a",
      "b",
    ]);
  }
  expect(ids(files)).toEqual(["b", "c", "a"]);
});

test("unresolved encrypted names always sort last, including after relocking", () => {
  const encrypted = {
    ...file,
    id: "a",
    name: "cipher",
    display: "file1",
    mode: "ENCRYPTED" as const,
  };
  const files = [{ ...encrypted, id: "z", name: "bad" }, encrypted, file];
  for (const ascending of [true, false]) {
    const sort = { field: "name" as const, ascending };
    expect(ids(sortFiles(files, sort, { cipher: "file1" }))).toEqual(
      ascending ? ["a", "b", "z"] : ["b", "a", "z"],
    );
    expect(ids(sortFiles(files, sort, {}))).toEqual(["b", "a", "z"]);
  }
});
