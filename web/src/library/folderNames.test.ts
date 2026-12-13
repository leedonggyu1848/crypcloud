import { expect, test, vi } from "vitest";
import {
  folderOrder,
  folderChange,
  convertFolders,
  restoreDirectory,
  displayFolders,
  openFolders,
} from "./folderNames";
import { folderTargets } from "./folderTargets";
import { folderResolver, importProblem } from "./folders";
import {
  createFolder,
  restoreFolder,
  updateFolder,
} from "../api/generated/client";
const sealFolder = vi.hoisted(() => vi.fn().mockResolvedValue("opaque"));
vi.mock("../vault/keys", () => ({
  keys: () => ({ sealFolder, openFolder: vi.fn().mockResolvedValue("é") }),
}));
vi.mock("../api/generated/client", () => ({
  createFolder: vi.fn(),
  updateFolder: vi.fn(),
  restoreFolder: vi.fn(),
}));
const signal = new AbortController().signal;
const plain = {
  name: "é",
  parentId: null,
  id: "one",
  revision: 3,
  trashed: false,
};
const sealed = { ...plain, name: "fallback", sealedName: "cipher" };
const path = (name: string) =>
  Object.assign(new File([""], "a"), { webkitRelativePath: name + "/a" });
test("compare normalized sibling names only with authenticated names", async () => {
  const [opened] = displayFolders(
    [sealed],
    await openFolders([sealed], () => true),
  );
  await expect(folderChange([sealed], undefined, "x", false)).rejects.toThrow(
    "키",
  );
  await expect(
    folderChange([opened!], undefined, " e\u0301 ", false),
  ).rejects.toThrow("동일");
  await expect(folderChange([plain], undefined, "é", true)).rejects.toThrow(
    "동일",
  );
  expect(await folderChange([], "parent", "é", true, opened)).toEqual({
    parentId: "parent",
    revision: 3,
    sealedName: "cipher",
    siblings: {},
  });
  await restoreDirectory(
    { ...opened!, trashed: true },
    [{ ...plain, id: "two" }],
    signal,
  );
  expect(sealFolder).toHaveBeenCalledWith("é (복원 1)");
  expect(restoreFolder).toHaveBeenCalledWith(
    "one",
    { revision: 3 },
    { revision: 3, sealedName: "opaque", siblings: { two: 3 } },
    { signal },
  );
});
test("batch imports never send path components or silently use plain folders", async () => {
  await expect(
    folderResolver("", [plain], true)(path("é"), signal),
  ).rejects.toThrow("일반");
  await expect(
    folderResolver("", [sealed])(path("secret"), signal),
  ).rejects.toThrow("키");
  vi.mocked(createFolder)
    .mockResolvedValueOnce({ id: "first", revision: 0 })
    .mockResolvedValueOnce({ id: "second", revision: 0 });
  const resolve = folderResolver("", [], true);
  expect(
    await Promise.all(
      ["secret", "secret", "next"].map((n) => resolve(path(n), signal)),
    ),
  ).toEqual(["first", "first", "second"]);
  expect(createFolder).toHaveBeenLastCalledWith(
    { sealedName: "opaque", siblings: { first: 0 } },
    { signal },
  );
});
test("partial conversion resumes from persisted revisions", async () => {
  const other = { ...plain, id: "two", name: "other" };
  const progress = vi.fn();
  vi.mocked(updateFolder)
    .mockResolvedValueOnce({ revision: 4, sealedName: "opaque" })
    .mockRejectedValueOnce(Error())
    .mockResolvedValueOnce({ revision: 4, sealedName: "next" });
  await expect(
    convertFolders([plain, other], signal, progress),
  ).rejects.toThrow("1/2");
  expect(progress).toHaveBeenCalledWith(0.5);
  await convertFolders(
    [
      { ...plain, revision: 4, sealedName: "opaque", nameState: "opened" },
      other,
    ],
    signal,
    progress,
  );
  expect(updateFolder).toHaveBeenCalledTimes(3);
  expect(updateFolder).toHaveBeenLastCalledWith(
    "two",
    { revision: 3, sealedName: "opaque", siblings: { one: 4 } },
    { signal },
  );
});
test("unknown names sort last in both directions", () => {
  const tree = [sealed, { ...plain, name: "a" }, { ...plain, name: "z" }];
  expect(tree.toSorted(folderOrder(false)).map((f) => f.name)).toEqual([
    "a",
    "z",
    "fallback",
  ]);
  expect(tree.toSorted(folderOrder(true)).map((f) => f.name)).toEqual([
    "z",
    "a",
    "fallback",
  ]);
});

test("only authenticated names on the same ID and envelope survive refresh", async () => {
  const cache = await openFolders([sealed], () => true);
  const moved = { ...sealed, parentId: "parent", revision: 4 };
  const changed = { ...sealed, sealedName: "rotated" };
  const views = displayFolders(
    [moved, changed, { ...sealed, id: "two" }],
    cache,
    true,
  );
  expect(views[0]).toMatchObject({ ...moved, name: "é", nameState: "opened" });
  expect(views.slice(1).map((f) => f.nameState)).toEqual([
    "pending",
    "pending",
  ]);
  const pending = importProblem("", [views[1]!], [path("x")], false);
  expect(pending?.unlock).toBe(false);
  expect(pending?.message).toContain("확인하고");
  const failed = displayFolders([changed], cache);
  const problem = importProblem("", failed, [path("x")], false);
  expect(problem?.unlock).toBe(false);
  expect(problem?.message).toContain("인증에 실패");
});
test("preflight checks every applicable prefix before creating anything", () => {
  const child = { ...sealed, id: "child", parentId: plain.id };
  const folders = [plain, child];
  expect(
    importProblem(
      "",
      folders,
      [new File([], "file"), path("other/sub"), path("other/sub")],
      false,
    ),
  ).toBeUndefined();
  expect(importProblem("", folders, [path("é")], false)).toBeUndefined();
  expect(
    importProblem("", folders, [path("other/sub"), path("é/nested")], false)
      ?.unlock,
  ).toBe(true);
  expect(importProblem("", folders, [path("é")], true)?.message).toContain(
    "일반",
  );
  expect(
    importProblem("", folders, [path("other/..")], false)?.message,
  ).toContain("올바른");
  expect(
    importProblem("", [plain, { ...plain, id: "2" }], [path("é")], false)
      ?.message,
  ).toContain("동일");
});
test("move targets omit all descendants, including a stale cycle", () => {
  const child = { ...plain, id: "child", parentId: plain.id };
  const leaf = { ...plain, id: "leaf", parentId: child.id };
  const other = { ...plain, id: "other" };
  const tree = [leaf, child, { ...plain, parentId: leaf.id }, other];
  expect(folderTargets(tree, plain)).toEqual([other]);
  expect(folderTargets(tree)).toEqual(tree);
});
