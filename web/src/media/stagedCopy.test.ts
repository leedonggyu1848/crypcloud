// @vitest-environment node
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanFragmentStores, openFragmentStore } from "./fragmentStore";
import { stagedCopy } from "./stagedCopy";
import type { Save } from "./transcode";

const held = new Set<string>();
const estimate = vi.fn(async () => ({ quota: 1024 ** 3 }));
beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("navigator", {
    storage: { estimate },
    locks: {
      async request(
        name: string,
        options: LockOptions,
        run: (lock: object | null) => Promise<void>,
      ) {
        expect(options.ifAvailable).toBe(true);
        if (held.has(name)) return run(null);
        held.add(name);
        try {
          await run({});
        } finally {
          held.delete(name);
        }
      },
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  expect(held.size).toBe(0);
});

function setup() {
  const controller = new AbortController();
  const fail = vi.fn((error: unknown) => controller.abort(error));
  const stage = vi.fn();
  const queue = stagedCopy(360, controller.signal, fail, stage);
  let ready!: (writer: { save: Save }) => void;
  const writer = new Promise<{ save: Save }>((resolve) => {
    ready = resolve;
  });
  const save = vi.fn<Save>(async () => {});
  return {
    controller,
    stage,
    fail,
    queue,
    writer,
    save,
    publish: () => ready({ save }),
  };
}

async function stored(corrupt = false) {
  const [db] = await indexedDB.databases();
  return new Promise<ArrayBuffer[]>((resolve, reject) => {
    const req = indexedDB.open(db!.name!);
    req.addEventListener("success", () => {
      const tx = req.result.transaction("parts", "readwrite");
      const store = tx.objectStore("parts");
      const values = store.getAll();
      if (corrupt) store.put(new ArrayBuffer(16), 0);
      tx.addEventListener("complete", () => {
        req.result.close();
        resolve(
          values.result.filter((part: unknown) => part instanceof ArrayBuffer),
        );
      });
      tx.addEventListener("abort", () => reject(tx.error));
    });
  });
}

const data = Uint8Array.of(1, 2, 3).buffer;

test("stage ciphertext only, drain in order and protect live copies from cleanup", async () => {
  const { queue, writer, save, publish, controller, fail, stage } = setup();
  await queue.save(writer, data, 0, true);
  await queue.save(writer, data, 1, true);
  expect(save).not.toHaveBeenCalled();
  expect(stage).toHaveBeenLastCalledWith(2);
  await cleanFragmentStores();
  expect(await openFragmentStore(360, controller.signal)).toBeUndefined();
  const [first, second] = await stored();
  expect(first?.byteLength).toBe(data.byteLength + 16);
  expect(new Uint8Array(first!)).not.toEqual(new Uint8Array(second!));
  publish();
  await queue.save(writer, data, 2, false);
  await queue.drain();
  expect(save.mock.calls).toEqual([
    [data, 0],
    [data, 1],
    [data, 2],
  ]);
  expect(stage).toHaveBeenLastCalledWith(0);
  expect(fail).not.toHaveBeenCalled();
  expect(await indexedDB.databases()).toEqual([]);
});

test("quota cap drains previous parts before directly writing the remaining parts", async () => {
  estimate.mockResolvedValueOnce({ quota: 64 * 1024 ** 2 });
  const { queue, writer, save, publish } = setup();
  await queue.save(writer, data, 0, true);
  const large = new ArrayBuffer(16 * 1024 ** 2);
  const next = queue.save(writer, large, 1, true);
  publish();
  await next;
  expect(await indexedDB.databases()).toEqual([]);
  await queue.save(writer, data, 2, false);
  await queue.drain();
  expect(save.mock.calls.map(([, i]) => i)).toEqual([0, 1, 2]);
});

test("denied storage keeps the direct writer available", async () => {
  estimate.mockRejectedValueOnce(Error("denied"));
  const { queue, writer, save, publish } = setup();
  publish();
  await queue.save(writer, data, 0, true);
  await queue.drain();
  expect(save).toHaveBeenCalledExactlyOnceWith(data, 0);
  expect(await indexedDB.databases()).toEqual([]);
});

test("abort releases storage even while publication is pending", async () => {
  const { controller, queue, writer, publish, save } = setup();
  await queue.save(writer, data, 0, true);
  controller.abort();
  await vi.waitFor(() => expect(held.size).toBe(0));
  expect(await indexedDB.databases()).toEqual([]);
  publish();
  await expect(queue.drain()).rejects.toThrow();
  expect(save).not.toHaveBeenCalled();
});

test("authentication failure blocks upload and removes the store", async () => {
  const { queue, writer, publish, save, fail } = setup();
  await queue.save(writer, data, 0, true);
  await stored(true);
  publish();
  await expect(queue.drain()).rejects.toThrow();
  expect(fail).toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  expect(await indexedDB.databases()).toEqual([]);
});
