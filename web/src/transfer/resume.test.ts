import { beforeEach, expect, test, vi } from "vitest";
import { prune, recover, withCheckpoint } from "./resume";
import { uploadProgress } from "../api/generated/client";
import { ApiError } from "../api/http";
vi.mock("../api/generated/client", () => ({ uploadProgress: vi.fn() }));
const hash = async (data: ArrayBuffer) => new TextDecoder().decode(data);
const run = (body: string, secure = true) =>
  withCheckpoint(
    new File([body], "test"),
    secure,
    signal,
    2,
    hash,
    async (name) => name ?? "single",
  );
const signal = new AbortController().signal;
const key = "crypcloud:pending:active";
const record = {
  version: crypto.randomUUID(),
  keys: [{ first: 0, salt: btoa("a".repeat(32)) }],
  time: Date.now(),
};
beforeEach(() => {
  const values: Record<string, string> = { [key]: JSON.stringify(record) };
  vi.stubGlobal(
    "localStorage",
    Object.assign(values, {
      getItem: (name: string) => values[name] ?? null,
      removeItem: (name: string) => {
        delete values[name];
      },
    }),
  );
});
test("discard only expired or corrupt checkpoints", () => {
  Object.assign(localStorage, {
    "crypcloud:pending:old": JSON.stringify({ ...record, time: 0 }),
    "crypcloud:pending:broken": "{",
    unrelated: "keep",
  });
  prune();
  expect(localStorage.getItem("crypcloud:pending:old")).toBeNull();
  expect(localStorage.getItem("crypcloud:pending:broken")).toBeNull();
  expect(localStorage.getItem("unrelated")).toBe("keep");
  expect(localStorage.getItem(key)).toBeTruthy();
});
test("use server progress and preserve the checkpoint on transient errors", async () => {
  expect(await recover("missing", signal)).toBeUndefined();
  vi.mocked(uploadProgress)
    .mockResolvedValueOnce({ completed: 3, published: false })
    .mockRejectedValueOnce(new ApiError(500));
  expect(await recover(key, signal)).toEqual({
    ...record,
    completed: 3,
    published: false,
  });
  await expect(recover(key, signal)).rejects.toThrow(ApiError);
  expect(localStorage.getItem(key)).toBeTruthy();
});
test.each([404, 409])("forget unusable upload after %i", async (status) => {
  vi.mocked(uploadProgress).mockRejectedValueOnce(new ApiError(status));
  expect(await recover(key, signal)).toBeUndefined();
  expect(localStorage.getItem(key)).toBeNull();
});
test("new uploads read no chunks and resumes verify every attempted byte", async () => {
  let busy = false;
  vi.stubGlobal("navigator", {
    locks: {
      request: (
        _key: string,
        _opts: unknown,
        callback: (lock: unknown) => Promise<string>,
      ) => callback(busy ? null : {}),
    },
  });

  expect(await run("ab")).toBe("single");
  localStorage.removeItem(key);
  const reads = vi.spyOn(Blob.prototype, "arrayBuffer");
  const first = await run("abcd");
  expect(reads).not.toHaveBeenCalled();
  const base = first.slice(0, first.lastIndexOf(":"));
  localStorage[first] = JSON.stringify({
    ...record,
    attempted: 2,
    fingerprint: JSON.stringify([JSON.stringify([base, "ab"]), "cd"]),
  });
  expect(await run("abce")).not.toBe(first);
  expect(await run("abcd", false)).not.toBe(first);
  expect(await run("abcd")).toBe(first);
  busy = true;
  await expect(run("abcd")).rejects.toThrow("다른 탭");
});
test("legacy checkpoints still verify the entire file", async () => {
  const legacy =
    "crypcloud:pending:" + JSON.stringify([true, "test", 4, "", ["ab", "cd"]]);
  localStorage[legacy] = JSON.stringify(record);
  vi.stubGlobal("navigator", {
    locks: {
      request: (
        _key: string,
        _opts: unknown,
        fn: (lock: unknown) => Promise<string>,
      ) => fn({}),
    },
  });
  expect(
    await withCheckpoint(
      new File(["abcd"], "test"),
      true,
      signal,
      2,
      async (data) => new TextDecoder().decode(data),
      async (k) => k!,
    ),
  ).toBe(legacy);
});
