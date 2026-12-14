import { IDBFactory } from "fake-indexeddb";
import { beforeEach, expect, it, vi } from "vitest";
import { setCsrf } from "../api/http";
import { snapshotSchema, type Item } from "../api/schemas";
import { MetadataConflict } from "../shared/highWater";
import { observeLibrary, requireFiles } from "./observations";

const open = vi.hoisted(() => vi.fn());
vi.mock("../vault/keys", () => ({ keys: () => ({ open }) }));
const uuid = (): string => crypto.randomUUID();
const scope = { account: uuid(), vaultId: uuid(), opened: true };
const locked = { ...scope, opened: false };
const file: Item = {
  id: uuid(),
  version: uuid(),
  name: "sample-envelope",
  mode: "ENCRYPTED",
  revision: 2,
  metadataId: uuid(),
  metadataRevision: 1,
  folderId: null,
  modified: "today",
  size: 1,
  mime: "text/plain",
  trashed: null,
  playback: null,
  thumbnail: false,
  favorite: false,
};
const signal = new AbortController().signal;
const data = (...files: Item[]) => ({
  vaultId: scope.vaultId,
  keyCheck: null,
  folders: [],
  files,
  limit: 100,
  used: 1,
});

beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  setCsrf("mock", scope.account);
  open.mockReset().mockResolvedValue("example.txt");
});

it("accepts M3, legacy and versioned metadata only as complete tuples", () => {
  for (const fields of [
    { metadataId: undefined, metadataRevision: undefined },
    { metadataId: null, metadataRevision: 0 },
    { metadataId: uuid(), metadataRevision: 3 },
  ])
    expect(snapshotSchema.safeParse(data({ ...file, ...fields })).success).toBe(
      true,
    );
  for (const fields of [
    { metadataId: undefined },
    { metadataRevision: undefined },
    { metadataId: null },
    { metadataRevision: 0 },
  ])
    expect(snapshotSchema.safeParse(data({ ...file, ...fields })).success).toBe(
      false,
    );
});

it("does not advance encrypted observations when locked, cancelled or authentication fails", async () => {
  await observeLibrary(scope, data(file), signal);
  const next = {
    ...file,
    revision: 4,
    metadataId: uuid(),
    metadataRevision: 2,
    name: "other-envelope",
  };
  await observeLibrary(locked, data(next), signal);
  await requireFiles(scope, [file], signal);
  open.mockRejectedValueOnce(Error());
  await expect(observeLibrary(scope, data(next), signal)).rejects.toThrow(
    "인증 실패",
  );
  const controller = new AbortController();
  open.mockImplementationOnce(() => controller.abort());
  await expect(
    observeLibrary(scope, data(next), controller.signal),
  ).rejects.toMatchObject({ name: "AbortError" });
  await requireFiles(scope, [file], signal);
  await expect(requireFiles(scope, [next], signal)).rejects.toThrow(
    MetadataConflict,
  );
});

it("compares opaque envelopes even across content changes, without saving a locked forward observation", async () => {
  await observeLibrary(scope, data(file), signal);
  const changed = {
    ...file,
    name: "other-envelope",
    revision: 3,
    version: uuid(),
  };
  await expect(observeLibrary(scope, data(changed), signal)).rejects.toThrow(
    MetadataConflict,
  );
  await expect(requireFiles(locked, [changed], signal)).rejects.toThrow(
    MetadataConflict,
  );
  await observeLibrary(scope, data({ ...changed, name: file.name }), signal);
  await expect(requireFiles(locked, [file], signal)).rejects.toThrow(
    MetadataConflict,
  );
});

it("keeps plain and legacy files usable without a key and checks the session", async () => {
  const plain: Item = {
    ...file,
    mode: "PLAIN",
    metadataId: null,
    metadataRevision: 0,
    name: "plain.txt",
  };
  await observeLibrary(locked, data(plain), signal);
  await requireFiles(locked, [plain], signal);
  expect(open).not.toHaveBeenCalled();
  setCsrf("mock", uuid());
  await expect(requireFiles(locked, [plain], signal)).rejects.toThrow(
    MetadataConflict,
  );
});

it("checks newly fetched rows but does not re-observe cached cursor pages", async () => {
  const first = data(file);
  const result = await observeLibrary(scope, first, signal);
  await observeLibrary(scope, data({ ...file, revision: 3 }), signal);
  const second = { ...file, id: uuid(), version: uuid() };
  const previous = { ...result, data: first };
  await observeLibrary(scope, data(file, second), signal, previous);
  await requireFiles(scope, [second], signal);
  await expect(requireFiles(scope, [file], signal)).rejects.toThrow(
    MetadataConflict,
  );
  await expect(
    observeLibrary(scope, data({ ...file }, second), signal, previous),
  ).rejects.toThrow(MetadataConflict);
});

it("keeps decrypted metadata out of locked results and the query cache", async () => {
  const row = {
    ...file,
    sealedInfo: "x".repeat(581),
    size: 65536,
    mime: "application/octet-stream",
  };
  const source = data(row);
  const header = JSON.stringify({
    padding: 1,
    size: 5,
    mime: "image/png",
  }).padEnd(384);
  open.mockResolvedValueOnce("a").mockResolvedValueOnce(header);
  const result = await observeLibrary(scope, source, signal);
  expect(result.files[0]).toMatchObject({
    size: 5,
    storedSize: 65536,
    mime: "image/png",
  });
  expect(row.size).toBe(65536);
  const append = await observeLibrary(scope, data(row), signal, {
    ...result,
    data: source,
  });
  expect(append.files[0]).toBe(result.files[0]);
  const previous = { ...result, data: source };
  const fresh = await observeLibrary(
    scope,
    data({ ...row, favorite: true }),
    signal,
    previous,
  );
  expect(fresh.files[0]).toMatchObject({
    favorite: true,
    size: 5,
    mime: "image/png",
    storedSize: 65536,
  });
  const closed = await observeLibrary(locked, source, signal);
  expect(closed.files[0]).toBe(row);
  expect(open).toHaveBeenCalledTimes(2);
  for (const change of [
    { size: 131072 },
    { sealedInfo: "z".repeat(581) },
    { version: uuid() },
  ]) {
    open.mockRejectedValueOnce(Error("wrong header"));
    await expect(
      observeLibrary(scope, data({ ...row, ...change }), signal, previous),
    ).rejects.toThrow("wrong header");
  }
});
