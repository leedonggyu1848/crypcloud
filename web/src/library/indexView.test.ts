import { test, expect, vi } from "vitest";
import { loadIndex } from "./pages";
import { defaults, paths } from "./indexView";
import { visibleEntries } from "./library";
const browse = vi.hoisted(() => vi.fn());
vi.mock("../api/generated/client", () => ({ browse }));
const folder = {
  id: crypto.randomUUID(),
  parentId: null,
  name: "Docs",
  revision: 0,
  trashed: false,
};
const child = {
  ...folder,
  id: crypto.randomUUID(),
  parentId: folder.id,
  name: "2026",
};
const vaultId = crypto.randomUUID();
const files = Array.from({ length: 405 }, (_, i) => ({
  id: crypto.randomUUID(),
  version: crypto.randomUUID(),
  revision: 0,
  folderId: i % 2 ? folder.id : child.id,
  mode: i % 2 ? "PLAIN" : "ENCRYPTED",
  name: i % 2 ? "Report" : "sealed",
  size: i,
  modified: "2026-01-01T12:00:00.000001Z",
  mime: "text/plain",
  favorite: false,
  trashed: i === 0 ? "today" : null,
  thumbnail: false,
  playback: null,
}));
const page = (start: number) => ({
  vaultId,
  keyCheck: null,
  used: 0,
  limit: 999999,
  folders: [folder, child],
  files: files.slice(start, start + 200),
});
test("combine overlapping cursor pages and order duplicate mixed-mode names by ID", async () => {
  browse
    .mockResolvedValueOnce(page(0))
    .mockResolvedValueOnce(page(199))
    .mockResolvedValueOnce(page(399));
  const data = await loadIndex(new AbortController().signal);
  expect(data.files).toHaveLength(405);
  const options = { ...defaults, global: true, sort: "name" };
  const view = (
    opts = options,
    names: Record<string, string> = { sealed: "Report" },
  ) => visibleEntries(data, "", "report", 0, names, undefined, opts).items;
  expect(view().map((f) => f.id)).toEqual(
    files
      .slice(1)
      .map((f) => f.id)
      .toSorted(),
  );
  expect(view(options, {})).toHaveLength(202);
  expect(
    view({
      ...options,
      min: "398",
      max: "403",
      since: "2025-12-31",
      until: "2026-01-02",
      mode: "ENCRYPTED",
      kind: "3",
      sort: "size",
    }).map((f) => f.size),
  ).toEqual([402, 400, 398]);
  expect(
    view({ ...options, sort: "modified", ascending: true }).map((f) => f.id),
  ).toEqual(view().map((f) => f.id));
  expect(paths(data.folders)(child.id)).toBe("내 저장소 / Docs / 2026");
  expect(JSON.stringify(browse.mock.calls)).not.toContain("Report");
});
test("stop before joining a different vault", async () => {
  browse
    .mockResolvedValueOnce(page(0))
    .mockResolvedValueOnce({ ...page(200), vaultId: crypto.randomUUID() });
  await expect(loadIndex(new AbortController().signal)).rejects.toThrow(
    "저장소",
  );
});
