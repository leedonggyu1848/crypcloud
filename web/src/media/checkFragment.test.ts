import { expect, test, vi } from "vitest";
import { checkFragments } from "./checkFragment";

const fixture = vi.hoisted(() => ({
  start: 0,
  delay: 0,
  key: true,
  drop: false,
  audio: true,
}));
vi.mock("mediabunny", () => ({
  MP4: {},
  BlobSource: vi.fn(),
  Input: class {
    getPrimaryVideoTrack() {
      return { getCodec: () => "avc" };
    }
    getPrimaryAudioTrack() {
      return fixture.audio ? { getCodec: () => "aac" } : null;
    }
    dispose() {}
  },
  EncodedPacketSink: class {
    private track: { getCodec: () => string };
    constructor(track: { getCodec: () => string }) {
      this.track = track;
    }
    getFirstPacket() {
      return { type: fixture.key ? "key" : "delta" };
    }
    *packets() {
      const audio = this.track.getCodec() === "aac";
      const rate = audio ? 50 : 30;
      for (let i = 0; i < 4 * rate; i++) {
        if (!audio && fixture.drop && i === 119) return;
        yield {
          timestamp: fixture.start + i / rate + (audio ? fixture.delay : 0),
          duration: 1 / rate,
          byteLength: 100,
        };
      }
    }
  },
}));
const data = new ArrayBuffer(20);
test.each([
  { start: 4.021 },
  { start: 3.998 },
  { key: false },
  { drop: true },
  { audio: false },
  { delay: 0.021 },
  { delay: -0.021 },
])("rejects damaged boundary %j", async (damage) => {
  const check = checkFragments(8, true);
  const before = { ...fixture };
  try {
    await check(data, 0);
    await check(data, 1);
    Object.assign(fixture, { start: 4 }, damage);
    await expect(check(data, 2)).rejects.toThrow();
  } finally {
    Object.assign(fixture, before);
  }
});
test("accepts consecutive video and audio without drift", async () => {
  const check = checkFragments(8, true);
  await check(data, 0);
  await check(data, 1);
  fixture.start = 4;
  try {
    await check(data, 2);
  } finally {
    fixture.start = 0;
  }
});
