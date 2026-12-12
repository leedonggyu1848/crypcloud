import { beforeEach, expect, test, vi } from "vitest";
import { prune, recover, withCheckpoint } from "../src/resume";
import { uploadProgress } from "../src/generated/client";
import { ApiError } from "../src/http";
vi.mock("../src/generated/client", () => ({ uploadProgress: vi.fn() }));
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
test("bind checkpoints to every chunk and protection mode and reject concurrent writers", async () => {
  let busy = false;
  const request = (
    _key: string,
    _options: unknown,
    callback: (lock: unknown) => Promise<string>,
  ) => callback(busy ? null : {});
  vi.stubGlobal("navigator", { locks: { request } });
  expect(await run("ab")).toBe("single");
  const first = await run("abcd");
  expect(await run("abce")).not.toBe(first);
  expect(await run("abcd", false)).not.toBe(first);
  expect(await run("abcd")).toBe(first);
  busy = true;
  await expect(run("abcd")).rejects.toThrow("다른 탭");
});

const run = (body: string, encrypted = true) =>
  withCheckpoint(
    new File([body], "test"),
    encrypted,
    signal,
    2,
    async (data) => new TextDecoder().decode(data),
    async (name) => name ?? "single",
  );
