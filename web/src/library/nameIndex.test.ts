import { expect, test, vi } from "vitest";
import { loadIndex } from "./indexSync";
import { nameIndex } from "./nameIndex";
import { openNames } from "./names";
import type { Item } from "../api/schemas";

const vault = crypto.randomUUID();
const folder = {
  id: crypto.randomUUID(),
  name: "Report",
  parentId: null,
  revision: 1,
  trashed: false,
};
const child = { ...folder, id: crypto.randomUUID(), parentId: folder.id };
const files = Array.from({ length: 400 }, (_, i): Item => ({
  id: crypto.randomUUID(),
  version: crypto.randomUUID(),
  name: "other",
  folderId: i % 2 ? child.id : folder.id,
  mode: "PLAIN",
  revision: 0,
  favorite: false,
  size: 0,
  mime: "text/plain",
  playback: null,
  thumbnail: false,
  modified: "2026-01-01T00:00:00.123456Z",
  trashed: null,
})).toSorted((a, b) => a.id.localeCompare(b.id));
function page(rows: Item[], vaultId = vault) {
  return Response.json({
    vaultId,
    boundary: "1",
    next: rows.length === 200 ? rows.at(-1)!.id : null,
    removedFolders: [],
    removedFiles: [],
    files: rows,
    folders: [folder, child, folder],
    keyCheck: null,
    limit: 100,
    used: 0,
  });
}
const open = vi.hoisted(() => vi.fn());
vi.mock("../vault/keys", () => ({ keys: () => ({ open }) }));

test("complete raw cursors, deduplicate IDs, and order mixed names across folders", async () => {
  const rows = files.slice();
  rows[0] = { ...rows[0]!, name: "Report10" };
  rows[199] = { ...rows[199]!, name: "Report2" };
  rows[200] = { ...rows[200]!, mode: "ENCRYPTED", name: "broken" };
  rows[399] = {
    ...rows[399]!,
    mode: "ENCRYPTED",
    name: "sealed",
    folderId: null,
  };
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(page(rows.slice(0, 200)))
    .mockResolvedValueOnce(page(rows.slice(200)))
    .mockResolvedValueOnce(page([rows[0]]))
    .mockResolvedValueOnce(page([]));
  vi.stubGlobal("fetch", fetch);
  const data = await loadIndex(vault, new AbortController().signal);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    "/api/search-index",
    ...[199, 399].map((i) => "/api/search-index?after=" + rows[i]!.id),
    "/api/search-index?since=1",
  ]);
  expect(data.files).toHaveLength(400);
  expect(data.folders).toHaveLength(2);
  open.mockImplementation(async (_: string, value: string) => {
    if (value === "broken") throw Error();
    return "Report2";
  });
  const result = await openNames(data.files, () => true);
  const index = nameIndex("user", data, result!.names, result!.failed);
  const ids = (desc: boolean) =>
    index.search(" REPORT ", desc).items.map((x) => x.file.id);
  expect(ids(false)).toEqual([199, 399, 0].map((i) => rows[i]!.id));
  expect(ids(true)).toEqual([0, 199, 399].map((i) => rows[i]!.id));
  expect(index.search("report").dirs.map((x) => x.id)).toEqual(
    [child.id, folder.id].toSorted(),
  );
  expect(index.search("").items.at(-1)?.failed).toBe(true);
  expect(index.search("broken").items).toHaveLength(0);
  expect(index.search("sealed").items).toHaveLength(0);
  expect(
    nameIndex("user", data, new Map(), new Set()).search("report").items,
  ).toHaveLength(2);
});
test("conflicting duplicate rows never overwrite an earlier observation", async () => {
  const first = files[0]!;
  const changed = { ...first, version: crypto.randomUUID() };
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(page([first, changed]))
      .mockResolvedValueOnce(page(files.slice(0, 200)))
      .mockResolvedValueOnce(page([changed])),
  );
  const signal = new AbortController().signal;
  await expect(loadIndex(vault, signal)).rejects.toThrow("변경을 중지");
  await expect(loadIndex(vault, signal)).rejects.toThrow("변경을 중지");
});
test("reject a changed store, repeated cursor or cancelled last page", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(page(files.slice(0, 200)))
    .mockResolvedValueOnce(page([], crypto.randomUUID()))
    .mockResolvedValueOnce(page(files.slice(0, 200)))
    .mockResolvedValueOnce(page(files.slice(0, 200)));
  vi.stubGlobal("fetch", fetch);
  const controller = new AbortController();
  await expect(loadIndex(vault, controller.signal)).rejects.toThrow("저장소");
  await expect(loadIndex(vault, controller.signal)).rejects.toThrow("동기화");
  fetch.mockImplementationOnce(() => {
    controller.abort();
    return page([]);
  });
  await expect(loadIndex(vault, controller.signal)).rejects.toThrow();
});

test("catch up writes behind a stable ID cursor then merge removals without mutating the cache", async () => {
  const first = files.slice(0, 200);
  const moved = { ...first[0]!, modified: "2026-02-01T00:00:00Z", revision: 1 };
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(page(first))
    .mockResolvedValueOnce(page([]))
    .mockResolvedValueOnce(page([moved]))
    .mockResolvedValueOnce(
      Response.json({
        vaultId: vault,
        files: [],
        folders: [],
        next: null,
        boundary: "9",
        removedFiles: [moved.id],
        removedFolders: [child.id],
      }),
    );
  vi.stubGlobal("fetch", fetch);
  const signal = new AbortController().signal;
  const data = await loadIndex(vault, signal);
  expect(data.files[0]).toEqual(moved);
  const after = await loadIndex(vault, signal, data);
  expect(after.files).toEqual(first.slice(1));
  expect(after.folders).toEqual([folder]);
  expect(data.files).toHaveLength(200);
  expect(data.folders).toHaveLength(2);
  expect(fetch.mock.calls[3]![0]).toBe("/api/search-index?since=1");
});
test("reject a second multi-page catch-up rather than publish a partial index", async () => {
  const fetch = vi.fn().mockImplementation(() => page([]));
  for (let i = 0; i < 2; i++)
    fetch
      .mockImplementationOnce(() => page(files.slice(0, 200)))
      .mockImplementationOnce(() => page([]));
  vi.stubGlobal("fetch", fetch);
  await expect(loadIndex(vault, new AbortController().signal)).rejects.toThrow(
    "다시 동기화",
  );
  expect(fetch).toHaveBeenCalledTimes(4);
});
