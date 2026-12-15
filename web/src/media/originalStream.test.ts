import { expect, test, vi } from "vitest";
import { ApiError } from "../api/http";
import { CHUNK } from "../transfer/parts";
import { originalRanges, originalStream } from "./originalStream";

const signal = new AbortController().signal;

test("only requested original parts are read, including across boundaries and after eviction", async () => {
  const read = vi.fn(async (i: number) => new Uint8Array(CHUNK).fill(i).buffer);
  const file = originalRanges({ size: CHUNK * 100, read });
  expect([
    ...new Uint8Array(await file.read(CHUNK - 1, CHUNK + 1, signal)),
  ]).toEqual([0, 1]);
  const first = await file.read(0, CHUNK, signal);
  structuredClone(first, { transfer: [first] });
  await file.read(CHUNK * 99, CHUNK * 99 + 1, signal);
  expect(new Uint8Array(await file.read(0, 1, signal))[0]).toBe(0);
  await file.read(CHUNK, CHUNK + 1, signal);
  file.clear();
  await file.read(CHUNK, CHUNK + 1, signal);
  expect(read.mock.calls.map(([i]) => i)).toEqual([0, 1, 99, 1, 1]);
  await expect(
    file.read(file.size - 1, file.size + 1, signal),
  ).rejects.toMatchObject({ kind: "limit" });
});

test("invalid ranges fail before reading and incomplete parts fail integrity checks", async () => {
  const read = vi.fn(async () => new ArrayBuffer(1));
  const file = originalRanges({ size: CHUNK * 100, read });
  for (const [first, last] of [
    [-1, 1],
    [0, 0],
    [1.5, 2],
    [0, 1.5],
    [0, 32 * 1024 * 1024 + 1],
  ] as const) {
    await expect(file.read(first, last, signal)).rejects.toMatchObject({
      kind: "limit",
    });
  }
  expect(read).not.toHaveBeenCalled();
  await expect(file.read(0, 1, signal)).rejects.toMatchObject({
    kind: "integrity",
  });
});

test.each([
  [new ApiError(403), "auth"],
  [new ApiError(404), "stale"],
  [new TypeError("fetch"), "network"],
  [Error("digest"), "integrity"],
] as const)(
  "verified read failures preserve %s as the cause of %s",
  async (cause, kind) => {
    const read = vi.fn().mockRejectedValue(cause);
    const file = originalRanges({ size: CHUNK, read });
    await expect(file.read(0, 1, signal)).rejects.toMatchObject({
      kind,
      cause,
    });
  },
);

test("an aborted seek cannot populate the cache or continue to the next part", async () => {
  const seek = new AbortController();
  const read = vi.fn(async () => {
    seek.abort();
    return new ArrayBuffer(CHUNK);
  });
  const file = originalRanges({ size: 2 * CHUNK, read });
  await expect(file.read(0, CHUNK + 1, seek.signal)).rejects.toMatchObject({
    name: "AbortError",
  });
  await file.read(0, 1, signal);
  expect(read).toHaveBeenCalledTimes(2);
});

test("a failed verified read never falls back to collecting the whole movie", async () => {
  const read = vi.fn().mockRejectedValue(Error("digest"));
  await expect(originalStream({ size: CHUNK, read }, signal)).rejects.toThrow(
    "digest",
  );
  expect(read).toHaveBeenCalledTimes(1);
});
