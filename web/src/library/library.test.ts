import { nameIndex } from "./nameIndex";
import { expect, test, vi } from "vitest";
import { category, size, visibleEntries } from "./library";
import { folderResolver } from "./folders";
import { openNames } from "./names";
import { hasDuplicate } from "./duplicates";
import { changeTrash } from "./trash";
import { createFolder, trashBatch } from "../api/generated/client";
import {
  snapshotSchema,
  keySchema,
  playbackSchema,
  manifestSchema,
} from "../api/schemas";
const browse = vi.hoisted(() => vi.fn());
vi.mock("../api/generated/client", () => ({
  createFolder: vi.fn(),
  browse,
  trashBatch: vi.fn(),
}));
const open = vi.hoisted(() => vi.fn());
vi.mock("../vault/keys", () => ({ keys: () => ({ open }) }));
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

test("a failed name does not hide healthy search matches across 32-file batches", async () => {
  const files = Array.from({ length: 33 }, (_, i) => ({
    ...data.files[0]!,
    id: crypto.randomUUID(),
    name: String(i),
  }));
  open.mockImplementation(async (_purpose: string, name: string) => {
    if (name === "32") throw Error("auth");
    return "healthy-" + name;
  });
  const result = await openNames(files, () => true);
  expect(result?.names.size).toBe(32);
  const visible = (query: string) =>
    visibleEntries(
      { ...data, files },
      "",
      query,
      0,
      Object.fromEntries(result!.names),
      result!.failed,
    ).items;
  expect(visible("healthy-0")).toHaveLength(1);
  expect(visible("healthy")).toHaveLength(32);
  expect(visible("인증 실패").map((f) => f.name)).toEqual(["32"]);
});

test("locking during name decryption discards late results and stops the queue", async () => {
  let active = true;
  open.mockClear().mockImplementation(async () => {
    await Promise.resolve();
    active = false;
    return "late";
  });
  const files = Array.from({ length: 33 }, (_, i) => ({
    ...data.files[0]!,
    name: String(i),
  }));
  expect(await openNames(files, () => active)).toBeUndefined();
  expect(open).toHaveBeenCalledTimes(32);
});

test.each([
  ["absent", 0],
  ["", 1],
] as const)(
  "duplicate on page two hidden by search %s or filter %i",
  async (search, filter) => {
    const match = { ...data.files[1]!, folderId: null };
    const first = Array.from({ length: 200 }, (_, i) => ({
      ...match,
      id: crypto.randomUUID(),
      name: String(i),
    }));
    expect(
      visibleEntries(
        { ...data, files: [...first, match] },
        "",
        search,
        filter,
        {},
      ).items,
    ).toHaveLength(0);
    browse
      .mockResolvedValueOnce({ ...data, files: first })
      .mockResolvedValueOnce({ ...data, files: [match] });
    const signal = new AbortController().signal;
    expect(
      await hasDuplicate([new File([], match.name)], "", [], false, signal),
    ).toBe(true);
    expect(browse).toHaveBeenLastCalledWith(
      {
        folder: undefined,
        trash: false,
        before: first[199]!.modified,
        after: first[199]!.id,
      },
      { signal },
    );
  },
);

test("look up imported destinations locally and never send a decrypted name", async () => {
  const secret = "private.txt";
  const chosen = Object.assign(new File([], secret), {
    webkitRelativePath: "Work/Sub/" + secret,
  });
  const check = (opened: boolean) =>
    hasDuplicate(
      [chosen],
      "",
      data.folders,
      opened,
      new AbortController().signal,
    );
  const encrypted = { ...data.files[0]!, folderId: child };
  const other = { ...data.files[1]!, folderId: id, name: secret };
  browse.mockClear().mockResolvedValue({ ...data, files: [encrypted, other] });
  open.mockClear().mockResolvedValue(secret);
  expect(await check(false)).toBe(false);
  expect(open).not.toHaveBeenCalled();
  expect(await check(true)).toBe(true);
  expect(browse).toHaveBeenLastCalledWith(
    expect.objectContaining({ folder: child }),
    expect.anything(),
  );
  expect(JSON.stringify(browse.mock.calls)).not.toContain(secret);
});

const batch = Array.from({ length: 501 }, () => ({
  id: crypto.randomUUID(),
  revision: 1,
}));
test.each([true, false])(
  "retry only the last file after a second batch conflict, restore=%s",
  async (restore) => {
    const signal = new AbortController().signal;
    vi.mocked(trashBatch)
      .mockClear()
      .mockResolvedValueOnce()
      .mockRejectedValueOnce(Error("conflict"));
    const last = {
      ...data.files[0]!,
      ...batch[500],
      revision: 2,
      trashed: restore ? "today" : null,
    };
    browse.mockResolvedValueOnce({ ...data, files: [last] });
    const result = await changeTrash(batch, restore, signal);
    const remaining = [{ id: last.id, revision: 2 }];
    expect(result).toEqual({ remaining, unknown: 0 });
    expect(trashBatch).toHaveBeenNthCalledWith(
      1,
      batch.slice(0, 500),
      { restore },
      { signal },
    );
    await changeTrash(result!.remaining, restore, signal);
    expect(trashBatch).toHaveBeenLastCalledWith(
      remaining,
      { restore },
      { signal },
    );
  },
);

test.each([true, false])(
  "cancel between groups after 500 commits, restore=%s",
  async (restore) => {
    const control = new AbortController();
    vi.mocked(trashBatch)
      .mockClear()
      .mockImplementationOnce(async () => control.abort());
    expect(await changeTrash(batch, restore, control.signal)).toEqual({
      remaining: batch.slice(500),
      unknown: 0,
    });
    expect(trashBatch).toHaveBeenCalledTimes(1);
  },
);

test.each([true, false])(
  "lost reply after commit is reconciled, restore=%s",
  async (restore) => {
    vi.mocked(trashBatch).mockRejectedValueOnce(TypeError("offline"));
    const last = {
      ...data.files[0]!,
      ...batch[500],
      trashed: restore ? null : "today",
    };
    browse.mockResolvedValueOnce({ ...data, files: [last] });
    expect(
      await changeTrash(
        batch.slice(500),
        restore,
        new AbortController().signal,
      ),
    ).toEqual({ remaining: [], unknown: 0 });
  },
);

test("global search keeps same-name siblings distinct and hides trash and sealed names", () => {
  const encrypted = data.files[0]!;
  const plain = data.files[1]!;
  const snapshot = {
    ...data,
    files: [
      encrypted,
      plain,
      { ...data.files[2]!, mode: "PLAIN" as const, name: plain.name },
    ],
  };
  function results(opened: boolean, query: string) {
    const names = opened
      ? new Map([[encrypted.name, plain.name]])
      : new Map<string, string>();
    const index = nameIndex("user", snapshot, names, new Set());
    const hits = index.search(query);
    return visibleEntries(snapshot, id, query, 0, {}, undefined, hits);
  }
  const hits = results(true, " SUN ");
  expect(hits.items.map((f) => f.id).toSorted()).toEqual(
    [id, child].toSorted(),
  );
  expect(hits.path(child)).toBe("내 저장소 / Work / Sub");
  expect(hits.path(null)).toBe("내 저장소");
  expect(results(false, "sun").items.map((f) => f.id)).toEqual([child]);
  expect(results(false, "ciphertext").items).toEqual([]);
  expect(results(false, "").items.find((f) => f.id === id)?.display).toBe(
    "암호화된 파일",
  );
  expect(results(true, "work").dirs).toEqual([folder]);
  expect(results(true, "sub").dirs.map((f) => f.id)).toEqual([child]);
});
