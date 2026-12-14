import { afterEach, describe, expect, test, vi } from "vitest";
import * as api from "../api/generated/client";
import type { Folder, Library } from "../api/schemas";
import * as restoreMod from "../transfer/restore";
import {
  buildContextMenu,
  clampMenuPosition,
  resolveContextTarget,
  type CoreMenuState,
  type MenuItem,
} from "./contextMenu";
import type { PublicState } from "./featureProps";
import { useLayout, type View } from "./library";
import { createLongPressController, exceededTouchMove } from "./longPress";
import { menuContributor } from "./menuContract";

function makeFile(id: string, overrides: Partial<View> = {}): View {
  return {
    id,
    version: "00000000-0000-4000-8000-000000000001",
    folderId: null,
    name: `${id}.txt`,
    display: `${id}.txt`,
    revision: 1,
    modified: "2026-01-01T00:00:00.000Z",
    size: 12,
    mode: "PLAIN",
    mime: "text/plain",
    thumbnail: false,
    trashed: null,
    playback: null,
    favorite: false,
    ...overrides,
  };
}

function makeFolder(id: string, overrides: Partial<Folder> = {}): Folder {
  return {
    id,
    parentId: null,
    name: `folder-${id}`,
    revision: 1,
    trashed: false,
    ...overrides,
  };
}

function createHarness(overrides: Partial<CoreMenuState & PublicState> = {}) {
  const f1 = makeFile("f1");
  const f2 = makeFile("f2", { favorite: true });
  const d1 = makeFolder("d1");
  const data: Library = {
    vaultId: "00000000-0000-4000-8000-000000000099",
    keyCheck: null,
    folders: [d1],
    files: [f1, f2],
    used: 24,
    limit: 1000,
  };
  const spies = {
    run: vi.fn(async (job: (signal: AbortSignal) => Promise<unknown>) => {
      await job(new AbortController().signal);
    }),
    read: vi.fn(async (job: (signal: AbortSignal) => Promise<unknown>) => {
      await job(new AbortController().signal);
    }),
    close: vi.fn(),
    show: vi.fn(),
    progress: vi.fn(),
    openFiles: vi.fn(),
    enqueue: vi.fn(),
    mark: vi.fn(),
    toggle: vi.fn(),
    requestKeys: vi.fn(),
    pick: vi.fn(),
    edit: vi.fn(),
    nav: vi.fn(),
    notify: vi.fn(),
    open: vi.fn(),
    guard: vi.fn(async () => {}),
    needsKey: vi.fn((file: View) => file.mode === "ENCRYPTED"),
  };
  const base = {
    busy: false,
    trash: false,
    grid: false,
    hasNextPage: false,
    syncing: false,
    error: null,
    opened: true,
    folder: "",
    item: undefined,
    dialogSection: undefined,
    initialFiles: [],
    resumePanel: undefined,
    data,
    items: [f1, f2],
    dirs: [d1],
    folders: [d1],
    path: (id: string | null) => (id ? `내 저장소 / ${id}` : "내 저장소"),
    selected: new Set<string>(),
    ...spies,
    ...overrides,
  };
  return {
    f1,
    f2,
    d1,
    spies,
    core: base as CoreMenuState,
    pub: base as PublicState,
  };
}

function findItem(items: readonly MenuItem[], label: string) {
  const match = items.find((item) => item.label === label);
  if (!match) throw Error(`Missing menu item: ${label}`);
  return match;
}

afterEach(() => {
  useLayout.setState({ grid: false, compact: false });
  vi.useRealTimers();
});

describe("context menu items by target", () => {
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

  test("disables rename for locked encrypted file and toggles favorite label", () => {
    const lockedFile = makeFile("enc", { mode: "ENCRYPTED", favorite: true });
    const { core, pub } = createHarness({ items: [lockedFile] });
    const items = buildContextMenu(
      { kind: "file", file: lockedFile },
      core,
      pub,
    );
    expect(findItem(items, "이름 변경").disabled).toBe(true);
    expect(findItem(items, "즐겨찾기 해제").disabled).toBe(false);
  });

  test("builds folder menu and handles locked folder move state", () => {
    const confirmSpy = vi.fn(() => true);
    vi.stubGlobal("window", { confirm: confirmSpy });
    const deleteSpy = vi
      .spyOn(api, "deleteFolder")
      .mockResolvedValue(undefined);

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

    const lockedFolder = makeFolder("locked", { nameState: "pending" });
    const lockedItems = buildContextMenu(
      { kind: "folder", folder: lockedFolder },
      core,
      pub,
    );
    expect(findItem(lockedItems, "이동").disabled).toBe(true);
    expect(findItem(lockedItems, "이름 변경·폴더명 암호화").disabled).toBe(
      false,
    );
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
    const restoreFileSpy = vi
      .spyOn(api, "restore")
      .mockResolvedValue(undefined);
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
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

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
});

describe("selection resolution, positioning, extensibility and touch long-press", () => {
  test("resolves right-click selection rules for unselected vs selected entries", () => {
    const f1 = makeFile("f1");
    const f2 = makeFile("f2");
    const f3 = makeFile("f3");
    const d1 = makeFolder("d1");
    const state = {
      items: [f1, f2, f3],
      dirs: [d1],
      selected: new Set([f1.id, f2.id]),
      trash: false,
    };

    // Right-clicking an already-selected item in multi-selection keeps selection.
    const kept = resolveContextTarget({ kind: "file", file: f1 }, state);
    expect(kept.nextSelection).toBeUndefined();
    expect(kept.target).toEqual({
      kind: "selection",
      files: [f1, f2],
      folders: [],
    });

    // Right-clicking an unselected item replaces selection with only that item.
    const replaced = resolveContextTarget({ kind: "file", file: f3 }, state);
    expect(replaced.nextSelection).toEqual(new Set([f3.id]));
    expect(replaced.target).toEqual({ kind: "file", file: f3 });

    // Right-clicking a folder in non-trash mode clears file selection.
    const folderClick = resolveContextTarget(
      { kind: "folder", folder: d1 },
      state,
    );
    expect(folderClick.nextSelection).toEqual(new Set());
    expect(folderClick.target).toEqual({ kind: "folder", folder: d1 });

    // Trash multi-selection retains both files and folders.
    const trashResult = resolveContextTarget(
      { kind: "folder", folder: d1 },
      {
        ...state,
        trash: true,
        selected: new Set([f1.id, "folder:" + d1.id]),
      },
    );
    expect(trashResult.nextSelection).toBeUndefined();
    expect(trashResult.target).toEqual({
      kind: "selection",
      files: [f1],
      folders: [d1],
    });
  });

  test("clamps menu position inside viewport boundaries", () => {
    expect(
      clampMenuPosition(
        { x: 100, y: 120 },
        { width: 220, height: 240 },
        { width: 1280, height: 800 },
      ),
    ).toEqual({ left: 100, top: 120 });

    expect(
      clampMenuPosition(
        { x: 1250, y: 780 },
        { width: 220, height: 240 },
        { width: 1280, height: 800 },
      ),
    ).toEqual({ left: 1030, top: 540 });

    expect(
      clampMenuPosition(
        { x: 50, y: 40 },
        { width: 240, height: 300 },
        { width: 200, height: 200 },
      ),
    ).toEqual({ left: 8, top: 8 });
  });

  test("custom menuContributor only accesses declared fields and merges by order", () => {
    const { core, pub, f1 } = createHarness();
    const custom = menuContributor(["busy"], (target, state) => {
      if (target.kind !== "file") return [];
      expect(Object.keys(state)).toEqual(["busy"]);
      return [
        {
          id: "feature:edit:open",
          label: "편집",
          disabled: state.busy,
          order: 15,
          run: vi.fn(),
        },
      ];
    });
    const items = buildContextMenu({ kind: "file", file: f1 }, core, pub, [
      custom,
    ]);
    expect(items.map((i) => i.label)).toEqual([
      "열기(미리보기)",
      "편집",
      "편집",
      "이름 변경",
      "휴지통으로 이동",
    ]);
  });

  test("touch long-press fires after hold, suppresses trailing click, and cancels on scroll/move", () => {
    vi.useFakeTimers();
    const onTrigger = vi.fn();
    const controller = createLongPressController<string>(onTrigger, 500);

    // Move beyond tolerance cancels long-press.
    expect(exceededTouchMove({ x: 0, y: 0 }, { x: 11, y: 0 })).toBe(true);
    controller.start(1, { x: 10, y: 20 }, "file-a");
    controller.move(1, { x: 25, y: 20 });
    vi.advanceTimersByTime(600);
    expect(onTrigger).not.toHaveBeenCalled();

    // Lifting finger early cancels long-press.
    controller.start(2, { x: 10, y: 20 }, "file-a");
    vi.advanceTimersByTime(300);
    controller.end(2);
    vi.advanceTimersByTime(300);
    expect(onTrigger).not.toHaveBeenCalled();

    // Stationary hold triggers long-press and suppresses the following click once.
    controller.start(3, { x: 40, y: 50 }, "file-b");
    vi.advanceTimersByTime(500);
    expect(onTrigger).toHaveBeenCalledWith("file-b", { x: 40, y: 50 });
    expect(controller.recentlyTriggered()).toBe(true);
    expect(controller.consumeSuppressedClick()).toBe(true);
    expect(controller.consumeSuppressedClick()).toBe(false);
  });
});
