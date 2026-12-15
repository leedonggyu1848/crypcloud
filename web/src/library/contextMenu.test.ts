import { afterEach, expect, test, vi } from "vitest";
import * as api from "../api/generated/client";
import * as restoreMod from "../transfer/restore";
import { buildContextMenu, type MenuItem } from "./contextMenu";
import { createHarness, makeFile, makeFolder } from "./menuFixture";
import { useLayout } from "./library";
function findItem(items: readonly MenuItem[], label: string) {
  const match = items.find((item) => item.label === label);
  if (!match) throw Error(`Missing menu item: ${label}`);
  return match;
}

afterEach(() => {
  useLayout.setState({ grid: false, compact: false });
});

test("builds empty area menu with all expected items and actions", () => {
  const { core, pub, spies, f1, f2 } = createHarness();
  const items = buildContextMenu({ kind: "empty" }, core, pub);
  expect(items.map((i) => i.label)).toEqual([
    "새 폴더",
    "파일 업로드",
    "폴더 업로드",
    "전체 선택",
    "격자 보기로 전환",
  ]);
  expect(items.every((i) => !i.disabled)).toBe(true);

  findItem(items, "새 폴더").run();
  expect(spies.show).toHaveBeenCalledWith("newFolder");

  findItem(items, "전체 선택").run();
  expect(spies.toggle).toHaveBeenCalledWith(true);
  expect(spies.mark).toHaveBeenCalledWith(new Set([f1.id, f2.id]));

  findItem(items, "격자 보기로 전환").run();
  expect(useLayout.getState().grid).toBe(true);
});

test("disables unavailable empty-area items instead of hiding them", () => {
  const { core, pub } = createHarness({
    trash: true,
    hasNextPage: true,
    grid: true,
  });
  const items = buildContextMenu({ kind: "empty" }, core, pub);
  expect(items.map((i) => [i.label, !!i.disabled])).toEqual([
    ["새 폴더", true],
    ["파일 업로드", true],
    ["폴더 업로드", true],
    ["전체 선택", true],
    ["목록 보기로 전환", false],
  ]);
});

test("builds file menu and executes reused core & feature actions", async () => {
  const confirmSpy = vi.fn(() => true);
  vi.stubGlobal("window", { confirm: confirmSpy });
  const favSpy = vi.spyOn(api, "favorite").mockResolvedValue(undefined);
  const trashSpy = vi.spyOn(api, "trash").mockResolvedValue(undefined);
  const restoreSpy = vi
    .spyOn(restoreMod, "restore")
    .mockResolvedValue(undefined);

  const { core, pub, spies, f1 } = createHarness();
  const items = buildContextMenu({ kind: "file", file: f1 }, core, pub);
  expect(items.map((i) => i.label)).toEqual([
    "열기(미리보기)",
    "편집",
    "다운로드",
    "이름 변경",
    "이동",
    "즐겨찾기 추가",
    "버전 기록",
    "휴지통으로 이동",
  ]);

  findItem(items, "열기(미리보기)").run();
  expect(spies.pick).not.toHaveBeenCalled();
  expect(spies.open).toHaveBeenCalledWith(f1);

  findItem(items, "편집").run();
  expect(spies.open).toHaveBeenCalledWith(f1, false, true);
  findItem(items, "다운로드").run();
  expect(spies.read).toHaveBeenCalled();
  expect(restoreSpy).toHaveBeenCalledWith(
    expect.objectContaining({ id: f1.id, name: f1.display }),
    expect.any(AbortSignal),
    expect.any(Function),
  );

  findItem(items, "이름 변경").run();
  expect(spies.show).toHaveBeenCalledWith("file", "edit");

  findItem(items, "이동").run();
  expect(spies.mark).toHaveBeenCalledWith(new Set([f1.id]));
  expect(spies.show).toHaveBeenCalledWith("feature:move");

  findItem(items, "즐겨찾기 추가").run();
  expect(favSpy).toHaveBeenCalledWith(f1.id, {
    revision: f1.revision,
    enabled: true,
  });

  findItem(items, "버전 기록").run();
  expect(spies.show).toHaveBeenCalledWith("file", "versions");

  findItem(items, "휴지통으로 이동").run();
  expect(confirmSpy).toHaveBeenCalled();
  expect(trashSpy).toHaveBeenCalledWith(f1.id, { revision: f1.revision });
});

test.each([
  [{ mime: "IMAGE/PNG" }, true],
  [{ mime: "image/webp" }, true],
  [{ mime: "image/jpeg" }, true],
  [{ mime: "image/avif" }, true],
  [{ mime: "image/gif" }, true],
  [{ mime: "image/svg+xml" }, false],
  [{ mime: "VIDEO/MP4" }, true],
  [{ mime: "", display: "movie.OGV" }, true],
  [{ playback: crypto.randomUUID() }, true],
  [{ hasRenditions: true }, true],
  [{ size: 100000 }, false],
  [{ size: 100001 }, true],
  [{ mode: "ENCRYPTED" }, true],
] as const)("edit disabled for %o: %s", (overrides, disabled) => {
  const file = makeFile("note", overrides);
  const { core, pub } = createHarness({ items: [file] });
  const items = buildContextMenu({ kind: "file", file }, core, pub);
  expect(findItem(items, "편집").disabled).toBe(disabled);
});

test("disables rename for locked encrypted file and toggles favorite label", () => {
  const lockedFile = makeFile("enc", { mode: "ENCRYPTED", favorite: true });
  const { core, pub } = createHarness({ items: [lockedFile] });
  const items = buildContextMenu({ kind: "file", file: lockedFile }, core, pub);
  expect(findItem(items, "이름 변경").disabled).toBe(true);
  expect(findItem(items, "즐겨찾기 해제").disabled).toBe(false);
});

test("builds folder menu and handles locked folder move state", () => {
  const confirmSpy = vi.fn(() => true);
  vi.stubGlobal("window", { confirm: confirmSpy });
  const deleteSpy = vi.spyOn(api, "deleteFolder").mockResolvedValue(undefined);

  const { core, pub, spies, d1 } = createHarness();
  const items = buildContextMenu({ kind: "folder", folder: d1 }, core, pub);
  expect(items.map((i) => i.label)).toEqual([
    "열기",
    "이름 변경·폴더명 암호화",
    "이동",
    "휴지통으로 이동",
  ]);

  findItem(items, "열기").run();
  expect(spies.nav).toHaveBeenCalledWith(d1.id);

  findItem(items, "이름 변경·폴더명 암호화").run();
  expect(spies.edit).toHaveBeenCalledWith(d1.id);
  expect(spies.show).toHaveBeenCalledWith("folder", undefined);

  findItem(items, "이동").run();
  expect(spies.show).toHaveBeenCalledWith("folder", "location");

  findItem(items, "휴지통으로 이동").run();
  expect(deleteSpy).toHaveBeenCalledWith(d1.id, { revision: d1.revision });

  const lockedFolder = makeFolder("locked", {
    sealedName: "cipher",
    nameState: "pending",
  });
  const lockedItems = buildContextMenu(
    { kind: "folder", folder: lockedFolder },
    core,
    pub,
  );
  expect(findItem(lockedItems, "이동").disabled).toBe(true);
  expect(findItem(lockedItems, "이름 변경·폴더명 암호화").disabled).toBe(false);
});

test("builds multi-selection menu and disables actions when selection has hidden items", async () => {
  const confirmSpy = vi.fn(() => true);
  vi.stubGlobal("window", { confirm: confirmSpy });
  const restoreSpy = vi
    .spyOn(restoreMod, "restore")
    .mockResolvedValue(undefined);
  const trashBatchSpy = vi
    .spyOn(api, "trashBatch")
    .mockResolvedValue(undefined);

  const f1 = makeFile("f1");
  const f2 = makeFile("f2");
  const { core, pub, spies } = createHarness({
    items: [f1, f2],
    selected: new Set([f1.id, f2.id]),
  });
  const items = buildContextMenu(
    { kind: "selection", files: [f1, f2], folders: [] },
    core,
    pub,
  );
  expect(items.map((i) => i.label)).toEqual([
    "선택 항목 다운로드",
    "이동",
    "휴지통으로 이동",
    "선택 해제",
  ]);

  findItem(items, "선택 항목 다운로드").run();
  await vi.waitFor(() => expect(restoreSpy).toHaveBeenCalledTimes(2));

  findItem(items, "이동").run();
  expect(spies.show).toHaveBeenCalledWith("feature:move");

  findItem(items, "휴지통으로 이동").run();
  expect(trashBatchSpy).toHaveBeenCalled();

  findItem(items, "선택 해제").run();
  expect(spies.mark).toHaveBeenCalledWith(new Set());
  expect(spies.toggle).toHaveBeenCalledWith(false);

  // Hidden selected item disables batch operations but keeps clear enabled.
  const partial = createHarness({
    items: [f1],
    selected: new Set([f1.id, f2.id]),
  });
  const partialItems = buildContextMenu(
    { kind: "selection", files: [f1], folders: [] },
    partial.core,
    partial.pub,
  );
  expect(partialItems.map((i) => [i.label, !!i.disabled])).toEqual([
    ["선택 항목 다운로드", true],
    ["이동", true],
    ["휴지통으로 이동", true],
    ["선택 해제", false],
  ]);
});

test("builds trash menu for file, folder, and mixed multi-selection", () => {
  const confirmSpy = vi.fn(() => true);
  vi.stubGlobal("window", { confirm: confirmSpy });
  const restoreFileSpy = vi.spyOn(api, "restore").mockResolvedValue(undefined);
  const purgeSpy = vi.spyOn(api, "purge").mockResolvedValue(undefined);

  const trashedFile = makeFile("tf1", { trashed: "2026-01-01T00:00:00Z" });
  const pendingDir = makeFolder("td1", {
    trashed: true,
    nameState: "pending",
  });
  const { core, pub } = createHarness({
    trash: true,
    items: [trashedFile],
    dirs: [pendingDir],
    selected: new Set([trashedFile.id, "folder:" + pendingDir.id]),
  });

  const fileItems = buildContextMenu(
    { kind: "file", file: trashedFile },
    core,
    pub,
  );
  expect(fileItems.map((i) => i.label)).toEqual(["복원", "영구 삭제"]);
  findItem(fileItems, "복원").run();
  expect(restoreFileSpy).toHaveBeenCalledWith(trashedFile.id, {
    revision: trashedFile.revision,
  });
  findItem(fileItems, "영구 삭제").run();
  expect(purgeSpy).toHaveBeenCalledWith(
    {
      files: [{ id: trashedFile.id, revision: trashedFile.revision }],
      folders: [],
    },
    expect.anything(),
  );
  expect(purgeSpy.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);

  const folderItems = buildContextMenu(
    { kind: "folder", folder: pendingDir },
    core,
    pub,
  );
  expect(findItem(folderItems, "복원").disabled).toBe(true);
  expect(findItem(folderItems, "영구 삭제").disabled).toBe(false);

  const mixedItems = buildContextMenu(
    { kind: "selection", files: [trashedFile], folders: [pendingDir] },
    core,
    pub,
  );
  expect(findItem(mixedItems, "복원").disabled).toBe(true);
  expect(findItem(mixedItems, "영구 삭제").disabled).toBe(false);
});
