import { expect, test, vi } from "vitest";
import { category, size, visibleEntries } from "./library";
import { folderResolver } from "./folders";
import { createFolder } from "../api/generated/client";
import {
  snapshotSchema,
  keySchema,
  playbackSchema,
  manifestSchema,
} from "../api/schemas";
vi.mock("../api/generated/client", () => ({ createFolder: vi.fn() }));
const id = crypto.randomUUID(),
  child = crypto.randomUUID(),
  dead = crypto.randomUUID();
const folder = {
  id,
  name: "Work",
  parentId: null,
  trashed: false,
  revision: 1,
};
const file = {
  id,
  version: id,
  folderId: null,
  mode: "ENCRYPTED",
  mime: "text/plain",
  name: "ciphertext",
  revision: 0,
  size: 64,
  modified: "today",
  trashed: null,
  thumbnail: false,
  playback: null,
  favorite: true,
};
const data = snapshotSchema.parse({
  vaultId: id,
  keyCheck: null,
  used: 192,
  limit: 500,
  folders: [
    folder,
    { ...folder, id: child, parentId: id, name: "Sub" },
    { ...folder, id: dead, trashed: true },
  ],
  files: [
    file,
    {
      ...file,
      id: child,
      name: "Sun.png",
      folderId: child,
      mode: "PLAIN",
      mime: "image/png",
    },
    { ...file, id: dead, trashed: "today" },
  ],
});
test("locked files reveal neither the name nor its search matches", () => {
  expect(visibleEntries(undefined, "", "", 0, {}).items).toEqual([]);
  const root = visibleEntries(data, "", "", 0, {});
  expect(root.items.map((x) => x.display)).toEqual(["암호화된 파일"]);
  expect(root.dirs).toEqual([folder]);
  expect(visibleEntries(data, "", "cipher", 0, {}).items).toEqual([]);
  expect(
    visibleEntries(data, "", " TAX ", 5, { ciphertext: "Tax.pdf" }).items,
  ).toHaveLength(1);
});
test("scope folders, media and trash separately", () => {
  const image = visibleEntries(data, child, "sun", 2, {});
  expect(image.items[0]?.display).toBe("Sun.png");
  expect(image.trail.map((x) => x.id)).toEqual([id, child]);
  const trash = visibleEntries(data, child, "", 4, {});
  expect(trash.items.map((x) => x.id)).toEqual([dead]);
  expect(trash.dirs.map((x) => x.id)).toEqual([dead]);
  const first = data.files[0];
  if (!first) throw Error("Missing fixture");
  expect(category(first)).toBe(3);
  expect(category({ ...first, mime: "video/mp4" })).toBe(1);
  expect([0, 1536, 1024 ** 4].map(size)).toEqual(["0 B", "1.5 KiB", "1 TiB"]);
});
test("reuse nested folders during a batch upload", async () => {
  const resolve = folderResolver("", [folder]);
  const signal = new AbortController().signal;
  vi.mocked(createFolder).mockResolvedValue({ id: child });
  expect(await resolve(path(""), signal)).toBeUndefined();
  expect(await resolve(path("Work/ Sub /a"), signal)).toBe(child);
  expect(await resolve(path("Work/Sub/b"), signal)).toBe(child);
  expect(createFolder).toHaveBeenCalledExactlyOnceWith(
    { parentId: id, name: "Sub" },
    { signal },
  );
});
test("reject malformed sizes, key material and playback durations", () => {
  const salt = btoa("a".repeat(32));
  expect(
    keySchema.safeParse({ format: 1, vault: id, secret: "abc" }).success,
  ).toBe(false);
  expect(
    playbackSchema.safeParse({ id, source: id, salt, durations: [1, 0] })
      .success,
  ).toBe(false);
  expect(
    manifestSchema.safeParse({
      version: id,
      mode: "PLAIN",
      size: -1,
      mime: "text/plain",
      salt,
    }).success,
  ).toBe(false);
  expect(snapshotSchema.safeParse({ ...data, used: -1 }).success).toBe(false);
});

const path = (webkitRelativePath: string) =>
  Object.assign(new File([], "file"), { webkitRelativePath });

test("build a root-first path and stop at missing or cyclic parents", () => {
  const leaf = crypto.randomUUID();
  const sub = { ...folder, id: child, parentId: id };
  const last = { ...folder, id: leaf, parentId: child };
  const trail = (folders: typeof data.folders) =>
    visibleEntries({ ...data, folders }, leaf, "", 0, {}).trail.map(
      (node) => node.id,
    );
  expect(trail([last, folder, sub])).toEqual([id, child, leaf]);
  expect(trail([last, sub])).toEqual([child, leaf]);
  expect(trail([last, { ...sub, parentId: leaf }])).toEqual([child, leaf]);
  expect(trail([{ ...last, parentId: leaf }])).toEqual([leaf]);
});
