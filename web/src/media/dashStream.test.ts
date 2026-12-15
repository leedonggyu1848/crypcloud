import { afterEach, expect, test, vi } from "vitest";
import { MAX_PLAYBACK_COPIES } from "../shared/playbackQuality";
import {
  openDashPresentation,
  withDash,
  type DashPlayback,
} from "./dashStream";
import { PlaybackError } from "./playback";
import type { Stream } from "./stream";

vi.mock("mp4box", () => ({
  MP4BoxBuffer: { fromArrayBuffer: (bytes: ArrayBuffer) => bytes },
  createFile: () => ({
    appendBuffer: vi.fn(),
    getInfo: () => ({
      videoTracks: [{ codec: "avc1.640028" }],
      audioTracks: [],
    }),
  }),
}));

afterEach(() => vi.unstubAllGlobals());

test("DASH accepts the copy limit and rejects overflow before reading any init segments", async () => {
  vi.stubGlobal("MediaSource", { isTypeSupported: () => true });
  const signal = new AbortController().signal;
  const segment = vi.fn(async () => new ArrayBuffer(1));
  const copies = Array.from({ length: MAX_PLAYBACK_COPIES + 1 }, () => ({
    copy: { id: crypto.randomUUID(), size: 100 },
    duration: 4,
    timeline: [{ start: 0, index: 1, duration: 4 }],
    segment,
    visible: vi.fn(),
    clear: vi.fn(),
  }));
  await expect(openDashPresentation(copies, signal)).rejects.toMatchObject({
    kind: "integrity",
  });
  expect(segment).not.toHaveBeenCalled();
  await expect(
    openDashPresentation(copies.slice(0, MAX_PLAYBACK_COPIES), signal),
  ).resolves.toBeTypeOf("function");
  expect(segment).toHaveBeenCalledTimes(MAX_PLAYBACK_COPIES);
});

test.each([
  undefined,
  "auth",
  "stale",
  "integrity",
  "limit",
  "network",
  "missing-copy",
] as const)(
  "HLS fallback preserves %s and treats untyped errors as copy failures",
  async (kind) => {
    vi.stubGlobal("MediaSource", undefined);
    const failure = kind && new PlaybackError(kind);
    const playback: DashPlayback = {
      copy: { id: crypto.randomUUID(), size: 100 },
      duration: 4,
      timeline: [{ start: 0, index: 1, duration: 4 }],
      segment: vi.fn(),
      visible: vi.fn(),
      clear: vi.fn(),
    };
    const fallback: Stream = Object.assign(
      (...[, , report]: Parameters<Stream>) => {
        report?.(failure);
        return vi.fn();
      },
      { preview: vi.fn() },
    );
    const onFailure = vi.fn();
    const stream = withDash(() => fallback)(playback, {
      onSeek: vi.fn(),
      onBuffered: vi.fn(),
    });
    vi.stubGlobal("HTMLVideoElement", class extends EventTarget {});
    const detach = stream(new HTMLVideoElement(), 0, onFailure);
    await vi.waitFor(() => expect(onFailure).toHaveBeenCalledOnce());
    if (failure) expect(onFailure.mock.calls[0]![0]).toBe(failure);
    else
      expect(onFailure).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "media", fatal: false }),
      );
    expect(playback.segment).not.toHaveBeenCalled();
    detach();
  },
);
