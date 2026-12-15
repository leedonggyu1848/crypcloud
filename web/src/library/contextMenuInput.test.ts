import { expect, test, vi, afterEach } from "vitest";
import {
  buildContextMenu,
  clampMenuPosition,
  resolveContextTarget,
} from "./contextMenu";
import { createHarness, makeFolder, makeFile } from "./menuFixture";
import { createLongPressController, exceededTouchMove } from "./longPress";
import { menuContributor } from "./menuContract";
afterEach(() => {
  vi.useRealTimers();
});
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

test("one visible file in a filtered selection keeps the multi-selection menu", () => {
  const file = makeFile("visible");
  const { core, pub } = createHarness({
    items: [file],
    selected: new Set([file.id, "hidden"]),
  });
  const { target, nextSelection } = resolveContextTarget(
    { kind: "file", file },
    core,
  );
  expect(nextSelection).toBeUndefined();
  expect(target).toEqual({ kind: "selection", files: [file], folders: [] });
  const items = buildContextMenu(target, core, pub, []);
  expect(
    items.find((item) => item.id === "core:trash-selection")?.disabled,
  ).toBe(true);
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
        id: "feature:example:open",
        label: "사용자 작업",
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
    "사용자 작업",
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
