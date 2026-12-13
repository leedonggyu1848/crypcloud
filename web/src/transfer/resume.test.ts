import { beforeEach, expect, test, vi } from "vitest";
import { clearCheckpoints } from "./checkpointKeys";
import { prune, recover, withCheckpoint } from "./resume";
import { uploadProgress } from "../api/generated/client";
import { setCsrf, ApiError } from "../api/http";
vi.mock("../api/generated/client", () => ({ uploadProgress: vi.fn() }));
const hash = async (data: ArrayBuffer) => new TextDecoder().decode(data);
const run = (body: string, secure = true) =>
  withCheckpoint(
    new File([body], "test"),
    ["vault", secure],
    signal,
    2,
    hash,
    async (name) => name ?? "single",
  );
const signal = new AbortController().signal;
const scope = "crypcloud:pending:v3:member:vault:";
const key = scope + "active";
const record = {
  version: crypto.randomUUID(),
  keys: [{ first: 0, salt: btoa("a".repeat(32)) }],
  time: Date.now(),
};
beforeEach(() => {
  setCsrf("token", "member");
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
    [scope + "old"]: JSON.stringify({ ...record, time: 0 }),
    [scope + "broken"]: "{",
    unrelated: "keep",
  });
  prune("vault");
  expect(localStorage.getItem(scope + "old")).toBeNull();
  expect(localStorage.getItem(scope + "broken")).toBeNull();
  expect(localStorage.getItem("unrelated")).toBe("keep");
  expect(localStorage.getItem(key)).toBeTruthy();
});
test("use server progress and preserve the checkpoint on transient errors", async () => {
  expect(await recover(scope + "missing", signal, "vault")).toBeUndefined();
  vi.mocked(uploadProgress)
    .mockResolvedValueOnce({ completed: 3, published: false })
    .mockRejectedValueOnce(new ApiError(500));
  expect(await recover(key, signal, "vault")).toEqual({
    ...record,
    completed: 3,
    published: false,
  });
  await expect(recover(key, signal, "vault")).rejects.toThrow(ApiError);
  expect(localStorage.getItem(key)).toBeTruthy();
});
test.each([404, 409])("forget unusable upload after %i", async (status) => {
  vi.mocked(uploadProgress).mockRejectedValueOnce(new ApiError(status));
  expect(await recover(key, signal, "vault")).toBeUndefined();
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
test("discard unscoped records without fetching their progress; clear only departing account", async () => {
  const legacy = "crypcloud:pending:v2:old";
  const other = "crypcloud:pending:v3:other:vault:active";
  localStorage[legacy] = JSON.stringify(record);
  localStorage[other] = JSON.stringify(record);
  clearCheckpoints();
  expect(localStorage.getItem(legacy)).toBeNull();
  expect(localStorage.getItem(key)).toBeTruthy();
  vi.mocked(uploadProgress).mockClear();
  expect(await recover(other, signal, "vault")).toBeUndefined();
  expect(await recover(key, signal, "other")).toBeUndefined();
  expect(uploadProgress).not.toHaveBeenCalled();
  clearCheckpoints("member");
  expect(localStorage.getItem(other)).toBeTruthy();
  expect(localStorage.getItem(key)).toBeNull();
});
test("identical targets are isolated even when the digest collides", async () => {
  vi.stubGlobal("navigator", {
    locks: {
      request: (
        _key: string,
        _opts: unknown,
        fn: (lock: unknown) => Promise<string>,
      ) => fn({}),
    },
  });
  const file = new File(["abcd"], "test");
  const start = (vault: string) =>
    withCheckpoint(
      file,
      [vault],
      signal,
      2,
      async () => "digest",
      async (name) => name ?? "single",
    );
  const first = await start("vault");
  localStorage[first] = JSON.stringify({
    ...record,
    fingerprint: first.slice(0, first.lastIndexOf(":")),
  });
  expect(await start("vault")).toBe(first);
  expect(await start("second")).not.toBe(first);
  setCsrf("token", "second");
  expect(await start("vault")).not.toBe(first);
  setCsrf("");
  expect(await start("vault")).toBe("single");
  expect(localStorage.getItem(first)).toBeTruthy();
});
