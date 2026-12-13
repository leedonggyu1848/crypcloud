import {
  IDBFactory,
  IDBObjectStore,
  IDBDatabase,
  IDBOpenDBRequest,
  IDBVersionChangeEvent,
} from "fake-indexeddb";
import { beforeEach, expect, it, vi } from "vitest";
import { highWater, MetadataConflict } from "./highWater";

const uuid = (): string => crypto.randomUUID();
const display = { id: uuid(), revision: 2 };
const file = { id: uuid(), revision: 5, version: uuid(), display };
const scope = { account: uuid(), vaultId: uuid() };
type Row = Omit<typeof file, "display"> & { display: typeof display | null };
const rows = (...items: Row[]) => ({ ...scope, items });
const current = rows(file);
const newer = { ...file, revision: 8, version: uuid() };

beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
});

it("allows another device's changes and restoration of older content at a new revision", async () => {
  await highWater("observe", current);
  await highWater("observe", current);
  await highWater("observe", rows(newer));
  const renamed = {
    ...newer,
    revision: 9,
    display: { id: uuid(), revision: 3 },
  };
  await highWater("observe", rows(renamed));
  const restore = rows({ ...renamed, revision: 10, version: file.version });
  await highWater("observe", restore);
  await highWater("requireCurrent", restore);
  await expect(highWater("check", current)).rejects.toThrow(MetadataConflict);
});

it.each([
  { ...file, revision: 4 },
  { ...file, version: uuid() },
  { ...file, display: { ...display, revision: 3 } },
  { ...newer, display: { ...display, revision: 1 } },
  { ...newer, display: { ...display, revision: 3 } },
  { ...newer, display: { ...display, id: uuid() } },
  { ...newer, display: null },
])(
  "rejects stale or inconsistent observations without replacing trust %#",
  async (item) => {
    await highWater("observe", current);
    await expect(highWater("observe", rows(item))).rejects.toThrow(
      MetadataConflict,
    );
    await highWater("requireCurrent", current);
  },
);

it("supports a legacy baseline and forward migration", async () => {
  await highWater("observe", rows({ ...file, revision: 0, display: null }));
  await highWater("observe", current);
  await highWater("requireCurrent", current);
});

it("isolates account, vault and file and canonicalizes UUIDs", async () => {
  await highWater("observe", rows(newer));
  await highWater("observe", { ...current, account: uuid() });
  await highWater("observe", { ...current, vaultId: uuid() });
  await highWater("observe", rows({ ...file, id: uuid() }));
  await expect(
    highWater("check", rows({ ...file, id: file.id.toUpperCase() })),
  ).rejects.toThrow(MetadataConflict);
});

it("does not trust incomplete checks or unobserved selections", async () => {
  await highWater("check", current);
  await expect(highWater("requireCurrent", current)).rejects.toThrow(
    MetadataConflict,
  );
  await highWater("observe", current);
  await highWater("check", rows(newer));
  await expect(highWater("requireCurrent", rows(newer))).rejects.toThrow(
    MetadataConflict,
  );
  await highWater("requireCurrent", current);
});

it("rolls back the whole batch on a later conflict", async () => {
  const other = { ...file, id: uuid() };
  await highWater("observe", rows(file, other));
  await expect(
    highWater("observe", rows(newer, { ...other, revision: 1 })),
  ).rejects.toThrow(MetadataConflict);
  await highWater("requireCurrent", rows(file, other));
});

it("serializes independent connections and never loses a higher mark", async () => {
  const results = await Promise.allSettled([
    highWater("observe", rows(newer)),
    highWater("observe", current),
  ]);
  expect(results[0]?.status).toBe("fulfilled");
  await highWater("requireCurrent", rows(newer));
  await expect(highWater("requireCurrent", current)).rejects.toThrow(
    MetadataConflict,
  );
});

it.each([
  rows(),
  rows(file, newer),
  rows({ ...file, revision: -1 }),
  rows({ ...file, revision: Number.MAX_SAFE_INTEGER + 1 }),
  rows({ ...file, version: "invalid" }),
  rows({ ...file, display: { ...display, revision: 0.5 } }),
  { ...current, account: "" },
  { ...current, items: [{ ...file, name: "sample" }] },
])("rejects invalid batches before persistence %#", async (input) => {
  await expect(highWater("observe", input)).rejects.toThrow();
  await expect(highWater("requireCurrent", current)).rejects.toThrow(
    MetadataConflict,
  );
});

it("does not advance when cancelled with a write in flight", async () => {
  const control = new AbortController();
  // oxlint-disable-next-line typescript/unbound-method -- call below preserves the transaction’s store as this.
  const put = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, "put").mockImplementationOnce(function (
    this: IDBObjectStore,
    value: unknown,
    key,
  ) {
    const request = put.call(this, value, key);
    queueMicrotask(() => control.abort());
    return request;
  });
  const pending = highWater("observe", current, control.signal);
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  await expect(highWater("requireCurrent", current)).rejects.toThrow(
    MetadataConflict,
  );
});

it("fails closed if local storage is unavailable", async () => {
  vi.stubGlobal("indexedDB", undefined);
  await expect(highWater("observe", current)).rejects.toThrow(
    "기록을 확인할 수 없습니다",
  );
});

it.each([undefined, { revision: "invalid" }])(
  "stores only identifiers and counters and refuses a malformed local record %#",
  async (invalid) => {
    await highWater("observe", current);
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("crypcloud-high-water");
      open.addEventListener("success", () => resolve(open.result));
      open.addEventListener("error", () => reject(open.error));
    });
    const tx = db.transaction("items", "readwrite");
    const store = tx.objectStore("items");
    const key = [scope.account, scope.vaultId, file.id];
    const read = store.get(key);
    store.put(invalid, key);
    await new Promise<void>((resolve, reject) => {
      tx.addEventListener("complete", () => resolve());
      tx.addEventListener("abort", () => reject(tx.error));
    });
    db.close();
    expect(read.result).toEqual({
      version: file.version,
      revision: file.revision,
      display,
    });
    await expect(highWater("observe", rows(newer))).rejects.toThrow(
      "기록을 확인할 수 없습니다",
    );
  },
);

it("reports a blocked open and closes the eventual connection without recording", async () => {
  const request = new IDBOpenDBRequest();
  const close = vi.fn();
  Object.defineProperty(request, "result", { value: { close } });
  vi.spyOn(indexedDB, "open").mockReturnValueOnce(request);
  const pending = highWater("observe", current);
  request.dispatchEvent(new IDBVersionChangeEvent("blocked"));
  await expect(pending).rejects.toThrow("기록을 확인할 수 없습니다");
  request.dispatchEvent(new IDBVersionChangeEvent("success"));
  expect(close).toHaveBeenCalledOnce();
  await expect(highWater("requireCurrent", current)).rejects.toThrow(
    MetadataConflict,
  );
});

it("releases the connection on versionchange even before transaction settlement", async () => {
  const close = vi.spyOn(IDBDatabase.prototype, "close");
  // oxlint-disable-next-line typescript/unbound-method -- call below keeps the original database receiver.
  const transaction = IDBDatabase.prototype.transaction;
  vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementationOnce(
    function (this: IDBDatabase, ...args) {
      const tx = transaction.apply(this, args);
      this.dispatchEvent(new IDBVersionChangeEvent("versionchange"));
      expect(close).toHaveBeenCalledOnce();
      return tx;
    },
  );
  await highWater("observe", current);
  await highWater("requireCurrent", current);
});
