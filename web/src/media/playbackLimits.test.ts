import { beforeEach, expect, test, vi } from "vitest";
import {
  MAX_PLAYBACK_PART_BYTES,
  MAX_PLAYBACK_PARTS,
  MAX_PLAYBACK_SEGMENTS,
  PLAYBACK_INIT_PARTS,
} from "../api/playbackLimits";
import {
  playbackDurationsSchema,
  playbackSchema,
  type Item,
} from "../api/schemas";
import { sha } from "../shared/binary";
import { FORWARD_BUFFER_BYTES, hasForwardRoom } from "./forwardBuffer";
import {
  listRenditions,
  loadRendition,
  MAX_CACHE_BYTES,
  MAX_PART_BYTES,
  type Copy,
} from "./playback";

const { open, part } = vi.hoisted(() => ({ open: vi.fn(), part: vi.fn() }));
vi.mock("../vault/keys", () => ({ keys: () => ({ open, part }) }));

const partLimit = 32 * 1024 * 1024;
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
const salt = btoa("s".repeat(32));
const data = new Uint8Array([1, 2, 3]);
const digest = await sha(data.buffer);
const fetcher = vi.fn<() => Promise<Response>>();
const signal = new AbortController().signal;

const reply = (value: unknown) =>
  fetcher.mockResolvedValueOnce(Response.json(value));
const manifest = (durations: number[]) =>
  JSON.stringify({
    source: item.version,
    id: copy.id,
    height: copy.height,
    salt,
    durations,
  });

const validDurations = (durations: number[]) =>
  playbackDurationsSchema.safeParse(durations).success &&
  playbackSchema.safeParse({
    id: copy.id,
    source: item.version,
    salt,
    durations,
  }).success;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", fetcher);
});

test("listings require distinct IDs and heights including zero for the base copy", async () => {
  const rows = [0, 360, 720, 1080].map((height) => ({
    ...copy,
    id: crypto.randomUUID(),
    height,
  }));
  reply(rows);
  await expect(listRenditions(item, signal)).resolves.toEqual(rows);
  for (const invalid of [
    [{ ...copy, height: undefined }],
    [{ ...copy, height: null }],
    [{ ...copy, height: 480 }],
    [copy, { ...copy, height: 360 }],
    [copy, { ...copy, id: crypto.randomUUID() }],
    [rows[0], { ...copy, height: 0 }],
  ]) {
    reply(invalid);
    await expect(listRenditions(item, signal)).rejects.toMatchObject({
      kind: "integrity",
    });
  }
});

test("playback copy limits derive media segment cap from total parts and init part", () => {
  expect(PLAYBACK_INIT_PARTS).toBe(1);
  expect(MAX_PLAYBACK_PARTS).toBe(20_000);
  expect(MAX_PLAYBACK_SEGMENTS).toBe(19_999);
  expect(MAX_PLAYBACK_PART_BYTES).toBe(partLimit);
  expect(MAX_PART_BYTES).toBe(partLimit);
  expect(MAX_CACHE_BYTES).toBe(32 * 1024 * 1024);

  expect(validDurations([])).toBe(false);
  expect(validDurations([4])).toBe(true);
  expect(validDurations(Array<number>(19_999).fill(1))).toBe(true);
  expect(validDurations(Array<number>(20_000).fill(1))).toBe(false);
});

test("playback descriptor aligns 1 to 19,999 media segments with 2 to 20,000 total parts", async () => {
  const single = Array<number>(1).fill(4);
  const maximum = Array<number>(19_999).fill(1);
  const overflow = Array<number>(20_000).fill(1);

  for (const [durations, totalParts] of [
    [[], 1],
    [maximum, 19_999],
    [overflow, 20_000],
    [overflow, 20_001],
  ] as const) {
    reply({
      manifest: manifest([...durations]),
      digests: Array<string>(totalParts).fill(digest),
    });
    await expect(loadRendition(item, copy, signal)).rejects.toMatchObject({
      kind: "integrity",
      fatal: true,
    });
  }

  reply({
    manifest: manifest(single),
    digests: Array<string>(2).fill(digest),
  });
  const one = await loadRendition(item, copy, signal);
  expect(one.timeline).toHaveLength(1);
  await expect(one.segment(2, signal)).rejects.toMatchObject({
    kind: "integrity",
  });

  reply({
    manifest: manifest(maximum),
    digests: Array<string>(20_000).fill(digest),
  });
  const full = await loadRendition(item, copy, signal);
  expect(full.timeline).toHaveLength(19_999);
  expect(full.duration).toBe(19_999);
  fetcher.mockResolvedValueOnce(new Response(data));
  expect(new Uint8Array(await full.segment(19_999, signal))).toEqual(data);
  await expect(full.segment(20_000, signal)).rejects.toMatchObject({
    kind: "integrity",
  });
});

test("playback reads accept exact 32 MiB parts and reject 1 byte over limit", async () => {
  const exact = new Uint8Array(partLimit);
  const exactDigest = await sha(exact.buffer);
  reply({
    manifest: manifest([4]),
    digests: [digest, exactDigest],
  });
  const stream = await loadRendition(item, copy, signal);

  fetcher.mockResolvedValueOnce(
    new Response(exact, { headers: { "Content-Length": String(partLimit) } }),
  );
  expect((await stream.segment(1, signal)).byteLength).toBe(partLimit);

  stream.clear();
  fetcher.mockResolvedValueOnce(
    new Response(data, {
      headers: { "Content-Length": String(partLimit + 1) },
    }),
  );
  await expect(stream.segment(1, signal)).rejects.toMatchObject({
    kind: "limit",
    fatal: true,
  });

  const oversized = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(exact);
      controller.enqueue(new Uint8Array([1]));
      controller.close();
    },
  });
  fetcher.mockResolvedValueOnce(new Response(oversized));
  await expect(stream.segment(1, signal)).rejects.toMatchObject({
    kind: "limit",
    fatal: true,
  });
});

test("forward buffer room allows exactly one maximum part and rejects one byte less", () => {
  const room = FORWARD_BUFFER_BYTES - MAX_PART_BYTES;
  expect(hasForwardRoom(room)).toBe(true);
  expect(hasForwardRoom(room + 1)).toBe(false);
  expect(hasForwardRoom(0)).toBe(true);
});
