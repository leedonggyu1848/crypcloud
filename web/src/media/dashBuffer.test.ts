import { stepOf } from "../api/failureStep";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { attachDash } from "./dashBuffer";
import { dashStream, type DashPlayback } from "./dashStream";

import { PlaybackError } from "./playback";
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

class BufferDouble extends EventTarget {
  updating = false;
  buffered = { length: 0 };
  appended: number[] = [];
  remove = vi.fn(() => {
    this.buffered.length = 0;
    this.updating = true;
  });
  appendBuffer(bytes: ArrayBuffer) {
    if (this.updating) throw Error("concurrent append");
    this.appended.push(bytes.byteLength);
    if (bytes.byteLength > 1) this.buffered.length = 1;
    this.updating = true;
  }
  finish() {
    this.updating = false;
    this.dispatchEvent(new Event("updateend"));
  }
}

function fixture() {
  const media = Object.assign(new EventTarget(), {
    readyState: "open",
    addSourceBuffer: () => buffer,
    endOfStream: vi.fn(),
  });
  const buffer = new BufferDouble();
  vi.stubGlobal("MediaSource", function () {
    return media;
  });
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:dash");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const video = Object.assign(new EventTarget(), {
    src: "",
    autoplay: false,
    play: vi.fn(async () => {}),
    error: null,
    currentTime: 0,
    seeking: false,
    removeAttribute: vi.fn(),
    load: vi.fn(),
  });
  const lifetime = new AbortController();
  const fail = vi.fn();
  const events = { onSeek: vi.fn(), onBuffered: vi.fn() };
  const reader = {
    visible: vi.fn(async () => true),
    clear: vi.fn(),
    segment: vi.fn<DashPlayback["segment"]>(
      async (index: number, _signal: AbortSignal) => new ArrayBuffer(index + 1),
    ),
  };
  const plan = {
    mime: "video/mp4",
    init: 0,
    duration: 32,
    entries: Array.from({ length: 8 }, (_, i) => ({
      index: i + 1,
      start: i * 4,
      end: (i + 1) * 4,
    })),
    position: (seconds: number) => Math.floor(seconds / 4),
  };
  async function start() {
    const signal = lifetime.signal;
    const stop = attachDash(video, 0, plan, reader, signal, fail, events);
    media.dispatchEvent(new Event("sourceopen"));
    await vi.advanceTimersByTimeAsync(0);
    return stop;
  }
  return { start, reader, buffer, video, fail, lifetime, events };
}

test("request playback before the first frame only when the incoming intent is playing", async () => {
  const playing = fixture();
  playing.video.autoplay = true;
  const detach = await playing.start();
  expect(playing.video.play).toHaveBeenCalledOnce();
  detach();

  const paused = fixture();
  const stop = await paused.start();
  expect(paused.video.play).not.toHaveBeenCalled();
  stop();
});

test("report verified reads only after append and discard pending observations on seek", async () => {
  const { start, reader, buffer, events, video } = fixture();
  const stop = await start();
  reader.segment.mockImplementation(async (index, _, options) => {
    options?.onTransfer({
      index,
      generation: options.generation,
      bytes: 10,
      id: "copy",
      elapsedMs: 4,
    });
    return new ArrayBuffer(index + 1);
  });
  buffer.finish();
  await vi.advanceTimersByTimeAsync(0);
  expect(events.onBuffered).not.toHaveBeenCalled();
  Object.assign(buffer.buffered, { start: () => 0, end: () => 4 });
  buffer.finish();
  expect(events.onBuffered).toHaveBeenCalledWith(
    expect.objectContaining({ generation: 0, index: 1 }),
    4,
  );
  await vi.advanceTimersByTimeAsync(0);
  video.dispatchEvent(new Event("seeking"));
  buffer.finish();
  expect(events.onSeek).toHaveBeenCalledOnce();
  expect(events.onBuffered).toHaveBeenCalledOnce();
  stop();
});

test("unsupported browser returns control without reading a part", async () => {
  vi.stubGlobal("MediaSource", undefined);
  const controller = new AbortController();
  await expect(dashStream([], "", controller.signal)).resolves.toBeUndefined();
  controller.abort();
  await expect(dashStream([], "", controller.signal)).rejects.toMatchObject({
    name: "AbortError",
  });
});

test.each(["auth", "integrity", "stale", "limit"] as const)(
  "preserve %s failure and detach once",
  async (kind) => {
    const { reader, start, fail, buffer, video } = fixture();
    const stop = await start();
    const error = new PlaybackError(kind);
    reader.segment.mockRejectedValueOnce(error);
    buffer.finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(fail.mock.calls[0]?.[0]).toBe(error);
    stop();
    expect(reader.clear).toHaveBeenCalledTimes(1);
    expect(video.load).toHaveBeenCalledTimes(1);
  },
);

test("a retired copy cancels reads and preserves the playhead until Video detaches", async () => {
  const { reader, start, fail, video } = fixture();
  reader.visible.mockResolvedValue(false);
  const stop = await start();
  await vi.advanceTimersByTimeAsync(5000);
  expect(reader.visible).toHaveBeenCalledOnce();
  expect(video.load).not.toHaveBeenCalled();
  stop();
  expect(fail).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "missing-copy", fatal: false }),
  );
  expect(reader.clear).toHaveBeenCalledOnce();
});

test("discard late seek and lifetime results even when the reader ignores cancellation", async () => {
  const { reader, start, buffer, video, fail, lifetime } = fixture();
  await start();
  let resolveLate!: (data: ArrayBuffer) => void;
  reader.segment.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveLate = resolve;
      }),
  );
  buffer.finish();
  const previous = reader.segment.mock.calls[1]![1];
  video.currentTime = 21;
  video.dispatchEvent(new Event("seeking"));
  expect(previous.aborted).toBe(true);
  resolveLate(new ArrayBuffer(999));
  await vi.advanceTimersByTimeAsync(0);
  expect(buffer.appended).toEqual([1, 6]);
  buffer.finish();
  lifetime.abort();
  await vi.advanceTimersByTimeAsync(0);
  expect(buffer.appended).toEqual([1, 6]);
  expect(fail).not.toHaveBeenCalled();
  expect(reader.clear).toHaveBeenCalledOnce();
});

test("serialize appends, cap lookahead and evict old data before extending", async () => {
  const { buffer, video, start } = fixture();
  const stop = await start();
  for (let i = 0; i < 6; i++) {
    buffer.finish();
    await vi.advanceTimersByTimeAsync(0);
  }
  expect(buffer.appended).toEqual([1, 2, 3, 4, 5, 6]);
  video.currentTime = 4;
  video.dispatchEvent(new Event("timeupdate"));
  await vi.advanceTimersByTimeAsync(0);
  expect(buffer.appended).toEqual([1, 2, 3, 4, 5, 6, 7]);
  video.currentTime = 8;
  video.dispatchEvent(new Event("timeupdate"));
  expect(buffer.remove).not.toHaveBeenCalled();
  buffer.finish();
  expect(buffer.remove).toHaveBeenCalledWith(0, 2);
  buffer.finish();
  await vi.advanceTimersByTimeAsync(0);
  expect(buffer.appended).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  stop();
});

test("reserve room for a maximum-size read before extending the forward buffer", async () => {
  const { buffer, reader, start } = fixture();
  const stop = await start();
  const part = new ArrayBuffer(32 * 1024 * 1024);
  reader.segment.mockResolvedValue(part);
  for (let i = 0; i < 3; i++) {
    buffer.finish();
    await vi.advanceTimersByTimeAsync(0);
  }
  expect(buffer.appended).toEqual([1, part.byteLength, part.byteLength]);
  expect(reader.segment).toHaveBeenCalledTimes(3);
  stop();
});

test("retry a transient fragment failure and resume polling after a transient visibility failure", async () => {
  const { reader, start, buffer, fail } = fixture();
  const stop = await start();
  reader.segment.mockRejectedValueOnce(new PlaybackError("network"));
  reader.visible.mockRejectedValueOnce(new PlaybackError("network"));
  buffer.finish();
  await vi.advanceTimersByTimeAsync(249);
  expect(buffer.appended).toEqual([1]);
  await vi.advanceTimersByTimeAsync(1);
  expect(buffer.appended).toEqual([1, 2]);
  expect(reader.segment.mock.calls.map(([index]) => index)).toEqual([0, 1, 1]);
  await vi.advanceTimersByTimeAsync(4000);
  expect(reader.visible).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(4000);
  expect(reader.visible).toHaveBeenCalledTimes(4);
  expect(fail).not.toHaveBeenCalled();
  stop();
});

test("stop after two network retries, immediately on authentication failure", async () => {
  const { reader, start, fail, buffer } = fixture();
  await start();
  const network = new PlaybackError("network");
  reader.segment.mockRejectedValue(network);
  buffer.finish();
  await vi.advanceTimersByTimeAsync(999);
  expect(fail).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(reader.segment).toHaveBeenCalledTimes(4);
  expect(fail).toHaveBeenCalledExactlyOnceWith(network);
  const next = fixture();
  const auth = new PlaybackError("auth");
  next.reader.visible
    .mockRejectedValueOnce(network)
    .mockRejectedValueOnce(auth);
  await next.start();
  await vi.advanceTimersByTimeAsync(10000);
  expect(next.reader.visible).toHaveBeenCalledTimes(2);
  expect(next.fail).toHaveBeenCalledExactlyOnceWith(auth);
});

test("seek and detach cancel queued media and visibility retries", async () => {
  const { reader, start, buffer, video, fail } = fixture();
  const network = new PlaybackError("network");
  reader.visible.mockRejectedValue(network);
  const stop = await start();
  reader.segment.mockRejectedValue(network);
  buffer.finish();
  await vi.advanceTimersByTimeAsync(100);
  video.currentTime = 21;
  video.dispatchEvent(new Event("seeking"));
  await vi.advanceTimersByTimeAsync(100);
  stop();
  expect(vi.getTimerCount()).toBe(0);
  await vi.advanceTimersByTimeAsync(10000);
  expect(reader.segment.mock.calls.map(([index]) => index)).toEqual([0, 1, 5]);
  expect(reader.visible).toHaveBeenCalledOnce();
  expect(fail).not.toHaveBeenCalled();
});

test("pass retired fragments to quality recovery without retrying", async () => {
  const { reader, start, buffer, fail } = fixture();
  const stop = await start();
  const missing = new PlaybackError("missing-copy");
  reader.segment.mockRejectedValue(missing);
  buffer.finish();
  await vi.advanceTimersByTimeAsync(10000);
  expect(reader.segment.mock.calls.map(([index]) => index)).toEqual([0, 1]);
  expect(fail).toHaveBeenCalledExactlyOnceWith(missing);
  stop();
});

test.each(["constructor", "url"])(
  "MediaSource %s errors clear reads and report once",
  async (step) => {
    const { start, reader, fail } = fixture();
    function broken(): never {
      throw Error(step);
    }
    if (step === "constructor") vi.stubGlobal("MediaSource", broken);
    else vi.spyOn(URL, "createObjectURL").mockImplementation(broken);
    const stop = await start();
    stop();
    expect(reader.clear).toHaveBeenCalledOnce();
    expect(fail).toHaveBeenCalledOnce();
    expect(stepOf(fail.mock.calls[0]![0])).toBe("MEDIA_SOURCE");
  },
);
