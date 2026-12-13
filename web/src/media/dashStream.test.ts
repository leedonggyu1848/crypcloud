import { afterEach, expect, test, vi } from "vitest";
import { withDash, type DashPlayback } from "./dashStream";
import { PlaybackError } from "./playback";
import type { Stream } from "./stream";

afterEach(() => vi.unstubAllGlobals());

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
