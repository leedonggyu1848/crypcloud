import { expect, test, vi } from "vitest";
import { attachDash } from "./dashBuffer";
import { dashStream, type DashPlayback } from "./dashStream";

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
    const stop = attachDash(
      video,
      0,
      plan,
      reader,
      lifetime.signal,
      fail,
      events,
    );
    media.dispatchEvent(new Event("sourceopen"));
    await Promise.resolve();
    return stop;
  }
  return { start, reader, buffer, video, fail, lifetime, events };
}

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
  await Promise.resolve();
  expect(events.onBuffered).not.toHaveBeenCalled();
  Object.assign(buffer.buffered, { start: () => 0, end: () => 4 });
  buffer.finish();
  expect(events.onBuffered).toHaveBeenCalledWith(
    expect.objectContaining({ generation: 0, index: 1 }),
    4,
  );
  await Promise.resolve();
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

test.each(["auth", "integrity", "stale", "limit", "network"])(
  "preserve %s failure and detach once",
  async (kind) => {
    const { reader, start, fail, buffer, video } = fixture();
    const stop = await start();
    const error = Object.assign(Error(), { kind, fatal: kind !== "network" });
    reader.segment.mockRejectedValueOnce(error);
    buffer.finish();
    await Promise.resolve();
    expect(fail.mock.calls[0]?.[0]).toBe(error);
    stop();
    expect(reader.clear).toHaveBeenCalledTimes(1);
    expect(video.load).toHaveBeenCalledTimes(1);
  },
);

test("visibility loss stops even a paused stream", async () => {
  const { reader, start, fail } = fixture();
  reader.visible.mockResolvedValue(false);
  await start();
  expect(fail).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "stale", fatal: true }),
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
  await Promise.resolve();
  expect(buffer.appended).toEqual([1, 6]);
  buffer.finish();
  lifetime.abort();
  await Promise.resolve();
  expect(buffer.appended).toEqual([1, 6]);
  expect(fail).not.toHaveBeenCalled();
  expect(reader.clear).toHaveBeenCalledOnce();
});

test("serialize appends, cap lookahead and evict old data before extending", async () => {
  const { buffer, video, start } = fixture();
  const stop = await start();
  for (let i = 0; i < 6; i++) {
    buffer.finish();
    await Promise.resolve();
  }
  expect(buffer.appended).toEqual([1, 2, 3, 4, 5, 6]);
  video.currentTime = 4;
  video.dispatchEvent(new Event("timeupdate"));
  await Promise.resolve();
  expect(buffer.appended).toEqual([1, 2, 3, 4, 5, 6, 7]);
  video.currentTime = 8;
  video.dispatchEvent(new Event("timeupdate"));
  expect(buffer.remove).not.toHaveBeenCalled();
  buffer.finish();
  expect(buffer.remove).toHaveBeenCalledWith(0, 2);
  buffer.finish();
  await Promise.resolve();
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
    await Promise.resolve();
  }
  expect(buffer.appended).toEqual([1, part.byteLength, part.byteLength]);
  expect(reader.segment).toHaveBeenCalledTimes(3);
  stop();
});
