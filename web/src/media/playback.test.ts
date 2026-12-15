import { stepOf } from "../api/failureStep";
import { beforeEach, expect, test, vi } from "vitest";
import type { Item } from "../api/schemas";
import { sha } from "../shared/binary";
import {
  listRenditions,
  loadRendition,
  MAX_CACHE_BYTES,
  MAX_PART_BYTES,
  type Copy,
} from "./playback";

const { open, part } = vi.hoisted(() => ({ open: vi.fn(), part: vi.fn() }));
vi.mock("../vault/keys", () => ({ keys: () => ({ open, part }) }));
const item: Item = {
  id: crypto.randomUUID(),
  version: crypto.randomUUID(),
  mode: "PLAIN",
  mime: "video/mp4",
  size: 42,
  name: "movie",
  folderId: null,
  revision: 1,
  thumbnail: false,
  modified: "",
  trashed: null,
  favorite: false,
  playback: null,
};
const copy: Copy = { id: crypto.randomUUID(), height: 720, size: 9 };
const meta = {
  source: item.version,
  id: copy.id,
  height: copy.height,
  salt: btoa("s".repeat(32)),
  durations: [4, 1.5],
};
const data = new Uint8Array([1, 2, 3]);
const digests = Array<string>(3).fill(await sha(data.buffer));
const fetcher = vi.fn<() => Promise<Response>>();
const signal = new AbortController().signal;
const reply = (value: unknown) =>
  fetcher.mockResolvedValueOnce(Response.json(value));
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", fetcher);
  reply({ manifest: JSON.stringify(meta), digests });
});

test("verified reads measure only transfers, isolate cache buffers and reject stale copies", async () => {
  const onTransfer = vi.fn();
  const stream = await loadRendition(item, copy, signal, {
    generation: 7,
    onTransfer,
  });
  expect(stream.duration).toBe(5.5);
  expect(stream.timeline).toEqual([
    { index: 1, start: 0, duration: 4 },
    { index: 2, start: 4, duration: 1.5 },
  ]);
  fetcher.mockResolvedValueOnce(new Response(data));
  const first = await stream.segment(0, signal);
  new Uint8Array(first).fill(0);
  reply([copy]);
  expect(await stream.segment(0, signal)).toEqual(data.buffer);
  expect(onTransfer).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ generation: 7, id: copy.id, index: 0, bytes: 3 }),
  );
  expect(stream.cachedBytes).toBe(3);
  reply([]);
  await expect(stream.segment(0, signal)).rejects.toMatchObject({
    kind: "missing-copy",
    fatal: false,
  });
  stream.clear();
  expect(stream.cachedBytes).toBe(0);
});

test("legacy descriptions accept missing height but reject a mismatched source or copy", async () => {
  fetcher.mockReset();
  const legacy = { ...meta, height: undefined };
  reply({ manifest: JSON.stringify(legacy), digests });
  expect(
    (await loadRendition(item, { ...copy, height: 0 }, signal)).duration,
  ).toBe(5.5);
  for (const invalid of [
    legacy,
    { ...meta, source: crypto.randomUUID() },
    { ...meta, id: crypto.randomUUID() },
    { ...meta, durations: [2] },
  ]) {
    reply({ manifest: JSON.stringify(invalid), digests });
    await expect(loadRendition(item, copy, signal)).rejects.toMatchObject({
      kind: "integrity",
      fatal: true,
    });
  }
  reply([copy, copy]);
  await expect(listRenditions(item, signal)).rejects.toMatchObject({
    kind: "integrity",
  });
});

test("verification and byte limits precede decryption, aborted responses never enter cache", async () => {
  const life = new AbortController();
  const onTransfer = vi.fn();
  open.mockResolvedValue(JSON.stringify(meta));
  const stream = await loadRendition(
    { ...item, mode: "ENCRYPTED" },
    copy,
    life.signal,
    { generation: 3, onTransfer },
  );
  fetcher.mockResolvedValueOnce(new Response("bad"));
  const integrity = { kind: "integrity", fatal: true };
  const corrupt = stream.segment(1, signal);
  await expect(corrupt).rejects.toMatchObject(integrity);
  expect(await corrupt.catch(stepOf)).toBe("VERIFY_PART");
  fetcher.mockResolvedValueOnce(
    new Response(data, {
      headers: { "Content-Length": String(MAX_PART_BYTES + 1) },
    }),
  );
  await expect(stream.segment(1, signal)).rejects.toMatchObject({
    kind: "limit",
    fatal: true,
  });
  expect(part).not.toHaveBeenCalled();
  fetcher.mockResolvedValueOnce(new Response(data));
  part.mockRejectedValueOnce(new TypeError("tag"));
  const rejected = stream.segment(1, signal);
  await expect(rejected).rejects.toMatchObject(integrity);
  expect(await rejected.catch(stepOf)).toBe("DECRYPT");
  fetcher.mockResolvedValueOnce(new Response(data));
  part.mockImplementationOnce(() => {
    life.abort();
    return data.buffer;
  });
  await expect(stream.segment(1, signal)).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(stream.cachedBytes).toBe(0);
  expect(onTransfer).not.toHaveBeenCalled();
});

test("only verified network reads with a playback observer produce adaptive samples", async () => {
  const stream = await loadRendition(item, copy, signal);
  const onTransfer = vi.fn();
  const observer = { generation: 9, onTransfer };
  fetcher.mockResolvedValueOnce(new Response(data));
  await stream.segment(1, signal);
  reply([copy]);
  await stream.segment(1, signal, observer);
  fetcher.mockResolvedValueOnce(new Response(null, { status: 403 }));
  await expect(stream.segment(2, signal, observer)).rejects.toMatchObject({
    kind: "auth",
  });
  fetcher.mockResolvedValueOnce(new Response("broken"));
  await expect(stream.segment(2, signal, observer)).rejects.toMatchObject({
    kind: "integrity",
  });
  expect(onTransfer).not.toHaveBeenCalled();
  fetcher.mockResolvedValueOnce(new Response(data));
  await stream.segment(2, signal, observer);
  expect(onTransfer).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      generation: 9,
      id: copy.id,
      index: 2,
      bytes: data.byteLength,
    }),
  );
});

test("only transient transport failures are retryable", async () => {
  const stream = await loadRendition(item, copy, signal);
  fetcher.mockRejectedValueOnce(new TypeError("offline"));
  await expect(loadRendition(item, copy, signal)).rejects.toMatchObject({
    kind: "network",
    fatal: false,
  });
  for (const [status, kind] of [
    [403, "auth"],

    [409, "integrity"],
    [429, "network"],
    [503, "network"],
  ] as const) {
    fetcher.mockResolvedValueOnce(new Response(null, { status }));
    await expect(stream.segment(1, signal)).rejects.toMatchObject({
      kind,
      fatal: kind !== "network",
    });
  }
  await expect(stream.segment(3, signal)).rejects.toMatchObject({
    kind: "integrity",
  });
  await expect(stream.segment(0, AbortSignal.abort())).rejects.toMatchObject({
    name: "AbortError",
  });
});

test("retained init and media bytes share one cap and release on lifetime abort", async () => {
  const life = new AbortController();
  open.mockResolvedValue(JSON.stringify(meta));
  const stream = await loadRendition(
    { ...item, mode: "ENCRYPTED" },
    copy,
    life.signal,
  );
  const length = MAX_CACHE_BYTES / 2 + 1;
  part.mockResolvedValue(new ArrayBuffer(length));
  for (const index of [0, 1, 0]) {
    fetcher.mockResolvedValueOnce(new Response(data));
    await stream.segment(index, signal);
    expect(stream.cachedBytes).toBe(length);
  }
  expect(part).toHaveBeenCalledTimes(3);
  life.abort();
  expect(stream.cachedBytes).toBe(0);
});

test("only a confirmed retirement recovers a 404 from a descriptor or segment", async () => {
  fetcher.mockReset();
  const missing = () =>
    fetcher.mockResolvedValueOnce(new Response(null, { status: 404 }));
  const other = { ...copy, id: crypto.randomUUID(), height: 360 };
  const refresh = vi.fn();
  missing();
  reply([other]);
  await expect(
    loadRendition(item, copy, signal, undefined, refresh),
  ).rejects.toMatchObject({ kind: "missing-copy", fatal: false });
  expect(refresh).toHaveBeenCalledWith([other]);
  reply({ manifest: JSON.stringify(meta), digests });
  const stream = await loadRendition(item, copy, signal);
  missing();
  reply([]);
  await expect(stream.segment(1, signal)).rejects.toMatchObject({
    kind: "missing-copy",
    fatal: false,
  });
  for (const row of [copy, { ...copy, size: 1 }, { ...copy, height: 360 }]) {
    missing();
    reply([row]);
    await expect(stream.segment(1, signal)).rejects.toMatchObject({
      kind: "integrity",
      fatal: true,
    });
  }
  for (const [status, kind] of [
    [404, "stale"],
    [409, "integrity"],
    [403, "auth"],
  ] as const) {
    missing();
    fetcher.mockResolvedValueOnce(new Response(null, { status }));
    await expect(stream.segment(1, signal)).rejects.toMatchObject({
      kind,
      fatal: true,
    });
  }
  missing();
  await expect(stream.visible(signal)).rejects.toMatchObject({
    kind: "stale",
    fatal: true,
  });
});

test("cancelling a recheck cannot refresh choices or report a missing copy", async () => {
  const refresh = vi.fn();
  const life = new AbortController();
  const stream = await loadRendition(
    item,
    copy,
    life.signal,
    undefined,
    refresh,
  );
  for (const controller of [new AbortController(), life]) {
    fetcher.mockResolvedValueOnce(new Response(null, { status: 404 }));
    fetcher.mockImplementationOnce(async () => {
      controller.abort();
      return Response.json([]);
    });
    await expect(
      stream.segment(1, controller === life ? signal : controller.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
  }
  expect(refresh).not.toHaveBeenCalled();
  expect(stream.cachedBytes).toBe(0);
});

test.each(["1", "3", "10", null])(
  "streamed bytes are verified at actual length with Content-Length %s",
  async (size) => {
    const stream = await loadRendition(item, copy, signal);
    const body = new ReadableStream({
      start(controller) {
        for (const value of data) controller.enqueue(Uint8Array.of(value));
        controller.close();
      },
    });
    fetcher.mockResolvedValueOnce(
      new Response(body, { headers: size ? { "Content-Length": size } : {} }),
    );
    expect(new Uint8Array(await stream.segment(1, signal))).toEqual(data);
  },
);
