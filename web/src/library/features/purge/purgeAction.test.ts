import { expect, test } from "vitest";
import { createHarness, makeFile, makeFolder } from "../../menuFixture";
import { fileKey, folderKey } from "../../selection";
import { canPurgeEntries, purgeTargets } from "./purgeAction";

test("purgeTargets selects visible mixed files and folders in trash only", () => {
  const visibleFile = makeFile("f1", {
    version: "v2",
    revision: 4,
    trashed: "2026-01-01T00:00:00Z",
  });
  const hiddenFile = makeFile("f2", {
    version: "v3",
    revision: 5,
    trashed: "2026-01-01T00:00:00Z",
  });
  const visibleDir = makeFolder("d1", { revision: 6, trashed: true });
  const hiddenDir = makeFolder("d2", { revision: 7, trashed: true });
  const selected = new Set([
    fileKey(visibleFile),
    fileKey(hiddenFile),
    folderKey(visibleDir),
    folderKey(hiddenDir),
  ]);
  const { pub } = createHarness({
    trash: true,
    items: [visibleFile],
    dirs: [visibleDir],
    selected,
  });

  const targets = purgeTargets(pub, false);
  expect(targets).toEqual({ files: [visibleFile], folders: [visibleDir] });
  expect(targets.files[0]).toBe(visibleFile);
  expect(targets.folders[0]).toBe(visibleDir);

  expect(purgeTargets({ ...pub, trash: false }, false)).toEqual({
    files: [visibleFile],
    folders: [],
  });
});

test("empty trash includes trashed entries hidden by search or filter", () => {
  const activeFile = makeFile("active");
  const visibleTrash = makeFile("t1", { trashed: "2026-01-01T00:00:00Z" });
  const filteredOutTrash = makeFile("t2", { trashed: "2026-01-02T00:00:00Z" });
  const activeDir = makeFolder("ad1", { trashed: false });
  const hiddenTrashDir = makeFolder("td1", { trashed: true });
  const { pub } = createHarness({
    trash: true,
    items: [visibleTrash],
    dirs: [],
    selected: new Set(),
    data: {
      vaultId: "00000000-0000-4000-8000-000000000099",
      keyCheck: null,
      files: [activeFile, visibleTrash, filteredOutTrash],
      folders: [activeDir, hiddenTrashDir],
      used: 36,
      limit: 1000,
    },
  });

  expect(purgeTargets(pub, true)).toEqual({
    files: [visibleTrash, filteredOutTrash],
    folders: [hiddenTrashDir],
  });
  expect(canPurgeEntries([visibleTrash], [], pub, false)).toBe(true);
  expect(
    canPurgeEntries([visibleTrash], [], { ...pub, syncing: true }, false),
  ).toBe(true);
  expect(
    canPurgeEntries([visibleTrash], [], { ...pub, syncing: true }, true),
  ).toBe(false);
  expect(
    canPurgeEntries([visibleTrash], [], { ...pub, error: Error("err") }, true),
  ).toBe(false);
  expect(canPurgeEntries([], [], pub, true)).toBe(false);
});
