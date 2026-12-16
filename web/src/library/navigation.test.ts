import { describe, expect, it, vi } from "vitest";
import { Visits, knownTrail, resolveTrail, type Visit } from "./navigation";
import { allFiles, trashSection } from "./sections";
import { id, child, data } from "./libraryFixture";

const list: Visit = {
  folder: "",
  section: allFiles,
  search: "",
  vaultSearch: false,
  multi: false,
  selected: new Set(),
  settings: false,
  trail: [],
  scroll: 0,
};
const subfolder = { ...list, folder: id, trail: [id] };
const allow = () => true;
function setup() {
  const ids: string[] = [];
  function record({ view }: { view: string }) {
    ids.push(view);
  }
  const go = vi.fn();
  vi.stubGlobal("history", { go, replaceState: record, pushState: record });
  const visits = new Visits();
  visits.record(list);
  return { ids, visits, go };
}
describe("workspace history", () => {
  it("keeps one entry per location and one per live search", async () => {
    const { ids, visits } = setup();
    visits.record(subfolder);
    visits.record(subfolder);
    visits.record({ ...subfolder, search: "p" });
    visits.record({ ...subfolder, search: "private" });
    visits.record({ ...list, section: trashSection });
    expect(ids).toHaveLength(4);
    expect(ids.join("")).not.toContain("private");
    expect((await visits.pop(ids[2], allow))?.search).toBe("private");
    expect((await visits.pop(ids[1], allow))?.folder).toBe(id);
    visits.clearSearch();
    expect((await visits.pop(ids[2], allow))?.search).toBe("");
    expect((await visits.pop(ids[3], allow))?.section).toBe(trashSection);
  });
  it("returns to selection from panels and consumes an explicit close", async () => {
    const { ids, visits, go } = setup();
    const multi = { ...list, multi: true, selected: new Set(["one"]) };
    visits.record(multi);
    visits.record({ ...multi, panel: "file" });
    visits.record({ ...multi, panel: "preview" });
    expect(await visits.pop(ids[1], allow)).toEqual(multi);
    expect((await visits.pop(ids[2], allow))?.panel).toBe("preview");
    visits.record(list);
    expect(go).toHaveBeenCalledWith(-2);
    expect(await visits.pop(ids[0], allow)).toBeUndefined();
    expect(await visits.pop(ids[1], allow)).toEqual(multi);
  });
  it("preserves a navigation started while history.back is pending", async () => {
    const { ids, visits } = setup();
    visits.record({ ...list, panel: "newFolder" });
    visits.record(list);
    visits.record(subfolder);
    await visits.pop(ids[0], allow);
    expect(ids).toHaveLength(3);
    expect(await visits.pop(ids[0], allow)).toEqual(list);
    expect(await visits.pop(ids[2], allow)).toEqual(subfolder);
  });
  it("treats a menu as an overlay and consumes it on folder navigation", async () => {
    const { ids, visits } = setup();
    const menu = { key: "folder:" + id, x: 15, y: 33 };
    visits.record({ ...list, menu });
    expect((await visits.pop(ids[0], allow))?.menu).toBeUndefined();
    expect((await visits.pop(ids[1], allow))?.menu).toEqual(menu);
    visits.record(subfolder);
    expect(ids).toHaveLength(2);
    expect(await visits.pop(ids[0], allow)).toEqual(list);
    expect(await visits.pop(ids[1], allow)).toEqual(subfolder);
  });
  it("starts a new chain on a previous session's entry", async () => {
    const { visits, ids, go } = setup();
    expect(await visits.pop("older-session", allow)).toBeUndefined();
    visits.record({ ...list, panel: "keys" });
    visits.record(list);
    expect(go).toHaveBeenCalledWith(-1);
    expect(await visits.pop(ids[1], allow)).toBeUndefined();
    visits.record(subfolder);
    expect(await visits.pop(ids[1], allow)).toEqual(list);
  });
});

describe("pending workspace navigation", () => {
  it("reverses a blocked back without losing forward history", async () => {
    const { ids, visits, go } = setup();
    visits.record(subfolder);
    expect(await visits.pop(ids[0], () => false)).toBeUndefined();
    expect(go).toHaveBeenCalledWith(1);
    expect(await visits.pop(ids[1], allow)).toBeUndefined();
    expect(await visits.pop(ids[0], allow)).toEqual(list);
    expect(await visits.pop(ids[1], allow)).toEqual(subfolder);
  });
  it("keeps the original entries and scroll while a leave decision is pending", async () => {
    const { ids, visits, go } = setup();
    const draft = { ...subfolder, panel: "preview" as const, scroll: 240 };
    visits.record(draft);
    const target = visits.pop(ids[0], async () => {
      await Promise.resolve();
      return true;
    });
    visits.scroll(0);
    visits.record({ ...draft, multi: true });
    visits.record(list);
    expect(ids).toHaveLength(2);
    expect(go).not.toHaveBeenCalled();
    expect(await target).toEqual(list);
    expect(await visits.pop(ids[1], allow)).toMatchObject({
      panel: "preview",
      multi: false,
      scroll: 240,
    });
  });
  it("ignores an outdated decision when the browser already returned to the draft", async () => {
    const { ids, visits, go } = setup();
    visits.record(subfolder);
    const pending = visits.pop(ids[0], async () => true);
    await visits.pop(ids[1], allow);
    expect(await pending).toBeUndefined();
    expect(go).not.toHaveBeenCalled();
    expect(await visits.pop(ids[0], allow)).toEqual(list);
  });
});
it("stops at the last valid ancestor on deletion or move and detects locks", () => {
  const moved = data.folders.map((f) =>
    f.id === child ? { ...f, parentId: null } : f,
  );
  expect(resolveTrail([id, child], moved).folder).toBe(id);
  expect(resolveTrail([id, child], data.folders).folder).toBe(child);
  expect(resolveTrail([id, child], []).folder).toBe("");
  expect(
    resolveTrail([id], [{ ...data.folders[0]!, sealedName: "sealed" }])
      .protectedName,
  ).toBe(true);
});

it("recovers a trail before file pages load and retains the validated prefix", () => {
  expect(knownTrail(child, data.folders)).toEqual([id, child]);
  expect(resolveTrail([], data.folders, child).folder).toBe(child);
  const missing = data.folders.filter((f) => f.id !== child);
  expect(resolveTrail([id, child], missing).trail).toEqual([id]);
  expect(resolveTrail([], missing, child).folder).toBe("");
});
