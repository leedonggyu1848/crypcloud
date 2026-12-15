import { stepOf } from "../api/failureStep";
import { expect, test, vi } from "vitest";
import { Events } from "hls.js";
import { hlsStream } from "./hls";
import { MAX_PART_BYTES, PlaybackError, type Playback } from "./playback";

interface Loader {
  load(
    ctx: { url: string },
    config: object,
    callbacks: { onSuccess: () => void; onError: () => void },
  ): void;
}
interface Fragment {
  sn: number;
  start: number;
  end: number;
  stats: { loaded: number };
}
type Listener = (event: string, data: { frag: Fragment }) => void;

const transport = vi.hoisted(() => {
  class FakeHls {
    static current: FakeHls;
    static failAt: string | undefined;
    readonly listeners: Listener[] = [];
    bufferingEnabled = true;
    stopLoad = vi.fn();
    startLoad = vi.fn();
    attachMedia = vi.fn(() => {
      if (FakeHls.failAt === "attach") throw Error("attach");
    });
    loadSource = vi.fn(() => {
      if (FakeHls.failAt === "load") throw Error("load");
    });
    destroy = vi.fn();
    readonly config: { loader: new () => Loader };
    constructor(config: FakeHls["config"]) {
      this.config = config;
      FakeHls.current = this;
      if (FakeHls.failAt === "constructor") throw Error("constructor");
    }
    on(event: Events, listener: Listener) {
      if (event === Events.FRAG_BUFFERED) this.listeners.push(listener);
    }
    buffered(sn: number, loaded = 100) {
      const frag = { sn, start: sn * 4, end: sn * 4 + 4, stats: { loaded } };
      for (const listener of this.listeners)
        listener(Events.FRAG_BUFFERED, { frag });
    }
    pauseBuffering() {
      this.bufferingEnabled = false;
    }
    resumeBuffering() {
      this.bufferingEnabled = true;
    }
    read(index: number) {
      new this.config.loader().load(
        { url: "/local/" + index + ".m4s" },
        {},
        { onSuccess: vi.fn(), onError: vi.fn() },
      );
    }
  }
  return FakeHls;
});
vi.mock("hls.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  default: transport,
}));

function setup() {
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("location", { origin: "http://localhost" });
  vi.stubGlobal(
    "HTMLVideoElement",
    class extends EventTarget {
      currentTime = 1;
      seeking = false;
      buffered = {
        length: 2,
        start: (i: number) => (i ? 30 : 0),
        end: (i: number) => (i ? 40 : 12),
      };
    },
  );
  const video = new HTMLVideoElement();
  const segment = vi.fn<Playback["segment"]>(async () => new ArrayBuffer(1));
  const playback: Playback = {
    copy: { id: "low", height: 360, size: 100 },
    duration: 12,
    timeline: [1, 2, 3].map((index) => ({
      index,
      start: 4 * (index - 1),
      duration: 4,
    })),
    segment,
    clear: vi.fn(),
    visible: async () => true,
    cachedBytes: 0,
  };
  const events = { onBuffered: vi.fn(), onSeek: vi.fn() };
  const stream = hlsStream(playback, events);
  const failure = vi.fn();
  const detach = stream(video, undefined, failure);
  const hls = transport.current;
  function read(index: number) {
    hls.read(index);
    const observer = segment.mock.calls.at(-1)![2]!;
    return () =>
      observer.onTransfer({
        generation: observer.generation,
        index,
        id: "low",
        bytes: 100,
        elapsedMs: 10,
      });
  }
  return { hls, video, events, read, detach, stream, failure, segment };
}

test("a retired media part immediately reaches the session without HLS network retries", async () => {
  const { hls, failure, segment, detach, events } = setup();
  try {
    const error = new PlaybackError("missing-copy");
    segment.mockRejectedValueOnce(error);
    hls.read(1);
    await vi.waitFor(() =>
      expect(failure).toHaveBeenCalledExactlyOnceWith(error),
    );
    expect(events.onBuffered).not.toHaveBeenCalled();
  } finally {
    detach();
  }
});

test("preview failures distinguish network errors from missing or untrusted media", async () => {
  const { stream, failure, segment, detach } = setup();
  try {
    for (const kind of [
      "network",
      "missing-copy",
      "auth",
      "integrity",
      "stale",
    ] as const) {
      failure.mockClear();
      const error = new PlaybackError(kind);
      segment.mockRejectedValueOnce(error);
      await expect(
        stream.preview(1, new AbortController().signal),
      ).rejects.toBe(error);
      if (kind === "network") expect(failure).not.toHaveBeenCalled();
      else expect(failure).toHaveBeenCalledExactlyOnceWith(error);
    }
  } finally {
    detach();
  }
});

test("HLS pairs media sequence numbers with verified parts once and discards late samples after seek", () => {
  const { hls, video, events, read, detach } = setup();
  try {
    read(2)();
    hls.buffered(0);
    expect(events.onBuffered).not.toHaveBeenCalled();
    hls.buffered(1);
    hls.buffered(1);
    expect(events.onBuffered).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ index: 2, generation: 0 }),
      11,
    );
    video.dispatchEvent(new Event("loadeddata"));
    read(1)();
    const late = read(3);
    video.currentTime = 5;
    video.dispatchEvent(new Event("seeking"));
    expect(events.onSeek).toHaveBeenCalledOnce();
    expect(hls.stopLoad).toHaveBeenCalledOnce();
    expect(hls.startLoad).toHaveBeenCalledWith(5);
    late();
    hls.buffered(0);
    hls.buffered(2);
    expect(events.onBuffered).toHaveBeenCalledOnce();
    read(3)();
    hls.buffered(2);
    expect(events.onBuffered).toHaveBeenLastCalledWith(
      expect.objectContaining({ index: 3, generation: 1 }),
      7,
    );
  } finally {
    detach();
  }
  video.dispatchEvent(new Event("seeking"));
  expect(events.onSeek).toHaveBeenCalledOnce();
  expect(hls.destroy).toHaveBeenCalledOnce();
});

test("forward budget counts overlapping segments once, reserves a full part and resumes as playback advances", () => {
  const { hls, video, detach } = setup();
  try {
    hls.buffered(0, MAX_PART_BYTES);
    hls.buffered(0, MAX_PART_BYTES);
    hls.buffered(8, MAX_PART_BYTES);
    expect(hls.bufferingEnabled).toBe(true);
    hls.buffered(1, 1);
    expect(hls.bufferingEnabled).toBe(false);
    video.currentTime = 4;
    video.dispatchEvent(new Event("timeupdate"));
    expect(hls.bufferingEnabled).toBe(true);
  } finally {
    detach();
  }
});

test.each(["constructor", "attach", "load"])(
  "HLS %s failure aborts the timer and releases any player",
  (step) => {
    vi.useFakeTimers();
    transport.failAt = step;
    try {
      const { failure, detach, hls } = setup();
      expect(failure).toHaveBeenCalledOnce();
      expect(stepOf(failure.mock.calls[0]![0])).toBe("HLS_INIT");
      detach();
      expect(hls.destroy).toHaveBeenCalledTimes(step === "constructor" ? 0 : 1);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      transport.failAt = undefined;
      vi.useRealTimers();
    }
  },
);
