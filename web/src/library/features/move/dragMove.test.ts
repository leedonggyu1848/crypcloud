import { discardOperation } from "../../operationScope";
import { autoScrollStep } from "../../autoScrollStep";
import { test, expect, vi } from "vitest";
import type { FileDragEnvironment } from "../../fileDrag";
import { isInternalFileDrag, FILE_DRAG_TYPE } from "../../fileDrag";
import type { View } from "../../library";
import { moveFiles } from "../../../api/generated/client";
import { canDropOnFolder, performDragMove, resolveDragBatch } from "./dragMove";
vi.mock("../../../api/generated/client", () => ({ moveFiles: vi.fn() }));
function item(id: string): View {
  return {
    id,
    display: id,
    name: id,
    version: id,
    mode: "PLAIN",
    folderId: "parent",
    revision: 2,
    size: 1,
    mime: "text/plain",
    favorite: false,
    trashed: null,
    thumbnail: false,
    modified: "today",
    playback: null,
  };
}
const first = item("a"),
  second = item("b");
const items = [first, second];
function environment(): FileDragEnvironment {
  return {
    items,
    folder: "parent",
    folders: [
      {
        id: "other",
        name: "other",
        parentId: null,
        revision: 1,
        trashed: false,
      },
    ],
    selected: new Set(["a", "b"]),
    opened: true,
    panel: undefined,
    trash: false,
    busy: false,
    warning: undefined,
    error: null,
    displayOnly: false,
    data: {
      vaultId: "vault",
      keyCheck: null,
      files: items,
      folders: [],
      limit: 100,
      used: 2,
    },
    run: async (job) => {
      await job(new AbortController().signal);
    },
    mark: vi.fn(),
    toggle: vi.fn(),
    notify: vi.fn(),
  };
}
test("source uses the full visible selection or one unselected item", () => {
  const versioned = { ...first, version: "v7", revision: 9 };
  const other = { ...second, version: "v8", revision: 11 };
  const selection = new Set(["a", "b"]);
  expect(resolveDragBatch(versioned, [versioned, other], selection)).toEqual({
    ok: true,
    batch: [versioned, other],
    fromSelection: true,
  });
  expect(
    resolveDragBatch(first, [first], new Set(["a", "folder:d1"])),
  ).toMatchObject({
    ok: false,
    hidden: 1,
  });
  expect(resolveDragBatch(other, [other], new Set(["a", "missing"]))).toEqual({
    ok: true,
    batch: [other],
    fromSelection: false,
  });
});
test("a drag needs a mutable listing and a different existing folder", () => {
  const env = environment();
  expect(canDropOnFolder("", items, env)).toBe(true);
  expect(canDropOnFolder("parent", items, env)).toBe(false);
  expect(canDropOnFolder("missing", items, env)).toBe(false);
  expect(canDropOnFolder("other", items, env)).toBe(true);
  for (const patch of [
    { trash: true },
    { busy: true },
    { displayOnly: true },
    { data: undefined },
  ]) {
    expect(canDropOnFolder("other", items, { ...env, ...patch })).toBe(false);
  }
});
test("preserves revisions and reports stale entries without retries", async () => {
  const env = environment();
  const runSpy = vi.fn(env.run);
  env.run = runSpy;
  vi.mocked(moveFiles).mockResolvedValueOnce(["b"]);
  await performDragMove(
    env,
    { ok: true, batch: items, fromSelection: true },
    "other",
  );
  expect(moveFiles).toHaveBeenCalledOnce();
  expect(vi.mocked(moveFiles).mock.calls[0]![0]).toEqual([
    { id: "a", revision: 2 },
    { id: "b", revision: 2 },
  ]);
  expect(runSpy).toHaveBeenCalledWith(expect.any(Function), true, items);
  expect(env.mark).toHaveBeenCalledWith(new Set(["b"]));
  expect(env.toggle).not.toHaveBeenCalled();
  expect(env.notify).toHaveBeenCalledWith(
    expect.stringContaining("b (b) · 파일 변경 또는 삭제"),
  );

  const singleEnv = environment();
  vi.mocked(moveFiles).mockResolvedValueOnce(["b"]);
  await performDragMove(
    singleEnv,
    { ok: true, batch: [second], fromSelection: false },
    "other",
  );
  expect(singleEnv.mark).not.toHaveBeenCalled();
  expect(singleEnv.toggle).not.toHaveBeenCalled();
});
test("OS files remain uploads, and scrolling is confined to viewport edges", () => {
  expect(isInternalFileDrag({ types: ["Files"] })).toBe(false);
  expect(isInternalFileDrag({ types: [FILE_DRAG_TYPE, "Files"] })).toBe(true);
  expect(autoScrollStep(5, 800)).toBeLessThan(0);
  expect(autoScrollStep(400, 800)).toBe(0);
  expect(autoScrollStep(795, 800)).toBeGreaterThan(0);
});

test.each([true, false])(
  "cancelled moves discard names and selections only after a lock (%s)",
  async (locked) => {
    const env = environment();
    const controller = new AbortController();
    env.run = async (job) => {
      await job(controller.signal);
    };
    vi.mocked(moveFiles).mockImplementationOnce(async () => {
      controller.abort();
      if (locked) discardOperation(controller);
      throw controller.signal.reason;
    });
    const file: View = { ...first, mode: "ENCRYPTED", display: "private-name" };
    await performDragMove(
      env,
      { ok: true, batch: [file], fromSelection: true },
      "other",
    );
    if (locked) {
      expect(env.mark).not.toHaveBeenCalled();
      expect(env.notify).not.toHaveBeenCalled();
    } else {
      expect(env.mark).toHaveBeenCalledWith(new Set(["a"]));
      expect(env.notify).toHaveBeenCalledWith(
        expect.stringContaining("private-name"),
      );
    }
  },
);
