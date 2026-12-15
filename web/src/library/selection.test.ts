import { expect, test } from "vitest";
import { makeFile, makeFolder } from "./menuFixture";
import {
  fileKey,
  folderKey,
  selectableKeys,
  toggleSelection,
  visibleSelection,
} from "./selection";

test("file-only selection keeps listing order and the selected versions", () => {
  const first = makeFile("a", { version: "v2", revision: 7 });
  const last = makeFile("b", { version: "v3", revision: 9 });
  const selected = new Set(["b", "hidden", "a"]);
  const result = visibleSelection({
    items: [first, makeFile("other"), last],
    selected,
  });
  expect(result).toEqual({
    files: [first, last],
    folders: [],
    count: 2,
    hidden: 1,
  });
  expect(result.files[0]).toBe(first);
  expect(result.files[1]).toBe(last);
  expect(visibleSelection({ items: [], selected })).toEqual({
    files: [],
    folders: [],
    count: 0,
    hidden: 3,
  });
});

test("only trash includes folder keys and counts visible mixed selections", () => {
  const file = makeFile("same");
  const folder = makeFolder("same", { revision: 5 });
  const listing = {
    items: [file],
    dirs: [folder, makeFolder("other")],
    selected: new Set(["same", "folder:same", "missing", "folder:missing"]),
    trash: false,
  };
  expect(selectableKeys(listing)).toEqual(["same"]);
  expect(visibleSelection(listing)).toEqual({
    files: [file],
    folders: [],
    count: 1,
    hidden: 3,
  });
  const trash = { ...listing, trash: true };
  expect(selectableKeys(trash)).toEqual([
    "same",
    "folder:same",
    "folder:other",
  ]);
  expect(visibleSelection(trash)).toEqual({
    files: [file],
    folders: [folder],
    count: 2,
    hidden: 2,
  });
});

test("toggling a folder never changes the matching file or the previous set", () => {
  const selected = new Set([fileKey(makeFile("same"))]);
  const key = folderKey(makeFolder("same"));
  const both = toggleSelection(selected, key);
  expect(toggleSelection(both, key)).toEqual(selected);
  expect(both).toEqual(new Set(["same", "folder:same"]));
  expect(selected).toEqual(new Set(["same"]));
});
