import { expect, expectTypeOf, test, vi } from "vitest";
import { inspectOptions, packageVideo } from "./packageVideo";
import {
  beginPlayback,
  cancel,
  commit,
  getBeginPlaybackUrl,
} from "../api/generated/client";
import { qualityHeights } from "../shared/playbackQuality";
import { put } from "../transfer/parts";
import { sha } from "../shared/binary";

const { inspect, part, next, seal, start, transcode } = vi.hoisted(() => ({
  inspect: vi.fn(),
  start: vi.fn(async () => ({ durations: [4, 4], init: new ArrayBuffer(1) })),
  transcode: vi.fn(),
  part: vi.fn(
    async (_mode: string, _context: unknown, _salt: string) =>
      new ArrayBuffer(17),
  ),
  next: vi.fn(async () => new ArrayBuffer(1)),
  seal: vi.fn(async (_scope: string, _meta: string) => "manifest"),
}));
vi.mock("../vault/keys", () => ({
  keys: () => ({ part, seal }),
}));
vi.mock("comlink", () => ({
  transfer: (data: ArrayBuffer) => data,
  proxy: (fn: unknown) => fn,
  wrap: () => ({
    inspect,
    start,
    transcode,
    next,
  }),
}));
vi.mock("../api/generated/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  beginPlayback: vi.fn(async () => ({ id: "copy" })),
  cancel: vi.fn(async () => {}),
  commit: vi.fn(async () => {}),
  getUploadUrl: (id: string, index: number) => id + "/" + index,
}));
vi.mock("../transfer/parts", () => ({ put: vi.fn() }));

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function stubWorker() {
  vi.clearAllMocks();
  vi.stubGlobal(
    "Worker",
    class {
      addEventListener() {}
      terminate() {}
    },
  );
}
function setup(options = {}) {
  stubWorker();
  const controller = new AbortController();
  const result = packageVideo({
    file: new File([], "video"),
    source: "original",
    signal: controller.signal,
    progress: vi.fn(),
    plan: {
      duration: 8,
      bytes: 3,
      sourceHeight: 720,
      codecs: "avc",
      audio: false,
      ...options,
    },
  });
  return { controller, result };
}

test.each([
  [359, 800_000, []],
  [360, 800_000, [360]],
  [361, 2_500_000, [360]],
  [720, 2_500_000, [360, 720]],
  [721, 5_000_000, [360, 720]],
  [1080, 5_000_000, [360, 720, 1080]],
  [1081, 12_000_000, [360, 720, 1080]],
] as const)(
  "server estimates for a %ip source keep its base bitrate and omit upscaling",
  async (sourceHeight, bitrate, heights) => {
    stubWorker();
    inspect.mockResolvedValueOnce({
      sourceHeight,
      duration: 8,
      audio: true,
      audioBitrate: 96_000,
    });
    const { base, qualities } = await inspectOptions(
      new File([], "video"),
      new AbortController().signal,
      true,
    );
    expect(base.bytes).toBe(bitrate + 96_000);
    expect(qualities.map((q) => q.height)).toEqual(heights);
    expect(qualities.map((q) => q.plan.bytes)).toEqual(
      [896_000, 2_596_000, 5_096_000].slice(0, heights.length),
    );
  },
);

test("direct base creation omits height from the URL and manifest and uses the legacy keys", async () => {
  vi.mocked(put).mockResolvedValue(undefined);
  await setup().result;
  const [source, params] = vi.mocked(beginPlayback).mock.calls[0]!;
  expect(getBeginPlaybackUrl(source, params)).toBe(
    "/api/versions/original/playback?count=3",
  );
  expect(part).toHaveBeenCalledWith(
    "encrypt",
    { id: "copy", source, height: 0 },
    expect.any(String),
    0,
    expect.any(ArrayBuffer),
  );
  const [scope, meta] = seal.mock.calls[0]!;
  expect(scope).toBe("playback/copy");
  expect(JSON.parse(meta)).not.toHaveProperty("height");
});

test("direct creation accepts only profile heights or omission", () => {
  expectTypeOf(packageVideo)
    .parameter(0)
    .toHaveProperty("height")
    .toEqualTypeOf<360 | 720 | 1080 | undefined>();
  expect(qualityHeights).toEqual([360, 720, 1080]);
});

test.each([360, 1080] as const)(
  "direct creation rejects a mismatched or oversized %ip profile for a 720p source",
  async (height) => {
    stubWorker();
    await expect(
      packageVideo({
        file: new File([], "video"),
        source: "original",
        signal: new AbortController().signal,
        progress: vi.fn(),
        plan: {
          sourceHeight: 720,
          duration: 8,
          bytes: 3,
          codecs: "avc",
          audio: false,
          profile: { maxHeight: 1080, bitrate: 5_000_000 },
        },
        height,
      }),
    ).rejects.toThrow("화질 설정 오류");
    expect(beginPlayback).not.toHaveBeenCalled();
  },
);

test("allow two concurrent PUTs, retry identical bytes, drain both before publishing", async () => {
  const first = gate();
  const last = gate();
  vi.mocked(put)
    .mockReturnValueOnce(first.promise)
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockResolvedValueOnce(undefined)
    .mockReturnValueOnce(last.promise);
  const { result } = setup();
  expect(commit).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(put).toHaveBeenCalledTimes(4));
  const calls = vi.mocked(put).mock.calls;
  expect(calls.map(([url]) => url)).toEqual([
    "copy/0",
    "copy/1",
    "copy/1",
    "copy/2",
  ]);
  expect(calls[1]![1]).toBe(calls[2]![1]);
  expect(calls[2]![4]).toBe(await sha(await part.mock.results[1]!.value));
  expect(part).toHaveBeenCalledTimes(3);
  expect(commit).not.toHaveBeenCalled();
  last.resolve();
  await last.promise;
  expect(commit).not.toHaveBeenCalled();
  first.resolve();
  await result;
  expect(commit).toHaveBeenCalledOnce();
});

test("a failed last write cancels only the copy", async () => {
  vi.mocked(put)
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(Error("failed"));
  await expect(setup().result).rejects.toThrow("failed");
  expect(beginPlayback).toHaveBeenCalledOnce();
  expect(cancel).toHaveBeenCalledExactlyOnceWith("copy");
  expect(commit).not.toHaveBeenCalled();
});

test("abort while the next segment is prepared stops subsequent writes", async () => {
  const first = gate();
  vi.mocked(put)
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(first.promise);
  const { controller, result } = setup();
  await vi.waitFor(() => expect(part).toHaveBeenCalledTimes(3));
  controller.abort();
  first.resolve();
  await expect(result).rejects.toMatchObject({ name: "AbortError" });
  expect(put).toHaveBeenCalledTimes(2);
  expect(commit).not.toHaveBeenCalled();
  expect(cancel).toHaveBeenCalledExactlyOnceWith("copy");
});

test("a failed PUT stops the worker even if the next segment never arrives", async () => {
  const blocked = gate();
  next.mockImplementationOnce(async () => {
    await blocked.promise;
    return new ArrayBuffer(1);
  });
  vi.mocked(put).mockRejectedValueOnce(Error("upload failed"));
  const { result, controller } = setup();
  const rejected = vi.fn();
  void result.catch(rejected);
  try {
    await vi.waitFor(() =>
      expect(rejected).toHaveBeenCalledWith(Error("upload failed")),
    );
    expect(cancel).toHaveBeenCalledExactlyOnceWith("copy");
    expect(controller.signal.aborted).toBe(false);
    expect(commit).not.toHaveBeenCalled();
  } finally {
    blocked.resolve();
    await result.catch(() => {});
  }
});

test("a segment failure aborts the outstanding PUT without waiting for a response", async () => {
  const blocked = gate();
  vi.mocked(put).mockReturnValueOnce(blocked.promise);
  next.mockRejectedValueOnce(Error("segment failed"));
  const { result, controller } = setup();
  const rejected = vi.fn();
  void result.catch(rejected);
  try {
    await vi.waitFor(() =>
      expect(rejected).toHaveBeenCalledWith(Error("segment failed")),
    );
    expect(vi.mocked(put).mock.calls[0]![3].aborted).toBe(true);
    expect(controller.signal.aborted).toBe(false);
    expect(cancel).toHaveBeenCalledExactlyOnceWith("copy");
    expect(commit).not.toHaveBeenCalled();
  } finally {
    blocked.resolve();
    await result.catch(() => {});
  }
});

const profile = { maxHeight: 360, bitrate: 800000 };
function encode(ffmpeg = false) {
  return setup({ profile, segments: 2, ffmpeg }).result;
}

test("a failed WebCodecs probe selects FFmpeg without starting WebCodecs again", async () => {
  await encode(true);
  expect(transcode).not.toHaveBeenCalled();
  expect(start).toHaveBeenCalledExactlyOnceWith(expect.any(File), profile);
  expect(commit).toHaveBeenCalledOnce();
});

function failAfterInit() {
  transcode.mockImplementationOnce(
    async (
      _file: File,
      _profile: unknown,
      save: (data: ArrayBuffer, index: number) => Promise<void>,
    ) => {
      await save(new ArrayBuffer(1), 0);
      return "CONVERSION_RUN";
    },
  );
}

test("a runtime conversion failure discards partial encrypted output and uses a new ticket and salt", async () => {
  vi.mocked(beginPlayback).mockResolvedValueOnce({ id: "partial" });
  failAfterInit();
  await encode();
  expect(cancel).toHaveBeenCalledExactlyOnceWith("partial");
  expect(transcode).toHaveBeenCalledOnce();
  expect(start).toHaveBeenCalledExactlyOnceWith(expect.any(File), profile);
  expect(part).toHaveBeenCalledTimes(4);
  expect(part.mock.calls[0]![2]).not.toBe(part.mock.calls[1]![2]);
  expect(commit).toHaveBeenCalledOnce();
  expect(vi.mocked(commit).mock.calls[0]![0]).toBe("copy");
});

test("a failed upload never triggers the FFmpeg retry", async () => {
  vi.mocked(put).mockRejectedValueOnce(Error("upload failed"));
  failAfterInit();
  await expect(encode()).rejects.toThrow("upload failed");
  expect(start).not.toHaveBeenCalled();
  expect(cancel).toHaveBeenCalledOnce();
});

test("a failed FFmpeg conversion does not open a ticket or retry", async () => {
  start.mockRejectedValueOnce(Error("FFmpeg failed"));
  await expect(encode(true)).rejects.toThrow("FFmpeg failed");
  expect(start).toHaveBeenCalledOnce();
  expect(beginPlayback).not.toHaveBeenCalled();
});
