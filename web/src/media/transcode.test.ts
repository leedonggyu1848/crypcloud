import { expect, test } from "vitest";
import { compatibleAvc, matchesProfile } from "./copyProfile";
import { timeline } from "./transcode";

test("rendition timing is deterministic through the last fractional frame", () => {
  expect(timeline(4)).toEqual([4]);
  expect(timeline(8)).toEqual([4, 4]);
  expect(timeline(8.125)).toEqual([4, 4, 0.125]);
  expect(timeline(36000)).toHaveLength(9000);
  expect(timeline(19_999 * 4)).toHaveLength(19_999);
  for (const invalid of [NaN, 0, -1, Infinity, 19_999 * 4 + 0.001, 20_000 * 4])
    expect(() => timeline(invalid)).toThrow();
});

test("packet copy requires constant timestamps, aligned keyframes and a bounded video bitrate", async () => {
  const frames = Array.from({ length: 240 }, (_, i) => ({
    timestamp: i / 30,
    duration: 1 / 30,
    type: i % 120 === 0 ? "key" : "delta",
    byteLength: 1000,
  }));
  async function* packets() {
    yield* frames;
  }
  expect(await matchesProfile(packets(), 8, 240000)).toBe(true);
  expect(await matchesProfile(packets(), 8, 239999)).toBe(false);
  expect(await matchesProfile(packets(), 8.1, 250000)).toBe(false);
  frames[120]!.type = "delta";
  expect(await matchesProfile(packets(), 8, 240000)).toBe(false);
  frames[120]!.type = "key";
  frames[119]!.type = "key";
  expect(await matchesProfile(packets(), 8, 240000)).toBe(false);
  frames[119]!.type = "delta";
  frames[90]!.timestamp += 0.002;
  expect(await matchesProfile(packets(), 8, 240000)).toBe(false);
});

test("copy only avc1 Baseline, Main or High within the target level", () => {
  expect(compatibleAvc("avc1.42E01E", 360)).toBe(true);
  expect(compatibleAvc("avc1.4d401f", 720)).toBe(true);
  expect(compatibleAvc("avc1.640028", 1080)).toBe(true);
  expect(compatibleAvc("avc1.64001f", 360)).toBe(false);
  expect(compatibleAvc("avc1.640020", 720)).toBe(false);
  expect(compatibleAvc("avc1.640029", 1080)).toBe(false);
  for (const codec of [
    undefined,
    "avc1",
    "avc1.640000",
    "avc1.6E001F",
    "avc1.7a001f",
    "avc1.f4001f",
    "avc3.64001f",
  ])
    expect(compatibleAvc(codec, 720)).toBe(false);
});
