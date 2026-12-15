import { expect, test, vi } from "vitest";
import { rangeReader } from "./originalReader";
import { CHUNK } from "./parts";

const source = { size: 9 * CHUNK, count: 9, mime: "video/mp4" };
const signal = new AbortController().signal;

test("native and copy reads keep eight recent parts independent of transferred buffers", async () => {
  const read = vi.fn(async (i: number) => new Uint8Array(CHUNK).fill(i).buffer);
  const file = rangeReader({ ...source, read }, signal);
  const limit = 32 * 1024 * 1024;
  await expect(file.read(0, limit + 1)).rejects.toThrow("잘못된 영상 범위");
  expect(read).not.toHaveBeenCalled();

  const bytes = new Uint8Array(await file.read(0, limit));
  expect([...bytes.subarray(CHUNK - 1, CHUNK + 1)]).toEqual([0, 1]);
  expect(bytes.at(-1)).toBe(7);
  const first = await file.read(0, CHUNK);
  structuredClone(first, { transfer: [first] });
  expect(first.byteLength).toBe(0);
  await file.read(limit, limit + 1);
  expect(new Uint8Array(await file.read(0, 1))[0]).toBe(0);
  await file.read(CHUNK, CHUNK + 1);
  expect(read.mock.calls.map(([i]) => i)).toEqual([
    0, 1, 2, 3, 4, 5, 6, 7, 8, 1,
  ]);
});

test("incomplete parts fail before caching even for a short request", async () => {
  const read = vi
    .fn(async () => new ArrayBuffer(CHUNK))
    .mockResolvedValueOnce(new ArrayBuffer(1));
  const file = rangeReader({ ...source, read }, signal);
  await expect(file.read(0, 1)).rejects.toThrow("파일 길이 불일치");
  await file.read(0, 1);
  expect(read).toHaveBeenCalledTimes(2);
});

test("a cancelled request discards its late part but keeps earlier cached parts", async () => {
  const seek = new AbortController();
  const read = vi.fn(async (i: number) => new Uint8Array(CHUNK).fill(i).buffer);
  const file = rangeReader({ ...source, read }, signal);
  await file.read(0, 1);
  const pending = file.read(CHUNK, 2 * CHUNK + 1, seek.signal);
  seek.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  await file.read(CHUNK - 1, CHUNK + 1);
  expect(read.mock.calls.map(([i]) => i)).toEqual([0, 1, 1]);
});

test("ending the lifetime aborts the in-flight part even with a separate request", async () => {
  const lifetime = new AbortController();
  const read = vi.fn(
    async (_i: number, _request?: AbortSignal) => new ArrayBuffer(CHUNK),
  );
  const file = rangeReader({ ...source, read }, lifetime.signal);
  const pending = file.read(0, CHUNK + 1, signal);
  lifetime.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(read.mock.calls[0]?.[1]?.aborted).toBe(true);
  expect(signal.aborted).toBe(false);
  await expect(file.read(0, 1)).rejects.toMatchObject({ name: "AbortError" });
  expect(read).toHaveBeenCalledTimes(1);
});
