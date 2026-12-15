import { reason } from "./copyActivity";
import { afterEach, expect, test, vi } from "vitest";
import { runCopyPlans } from "./runCopyPlans";
import { beginPlayback, cancel, commit } from "../api/generated/client";
import { sendPart } from "../transfer/sendPart";
import { acceleration } from "./copyProfile";
import { canEncodeVideo } from "mediabunny";
vi.mock("mediabunny", () => ({ canEncodeVideo: vi.fn() }));

const { encode, transcode } = vi.hoisted(() => ({
  encode: vi.fn(),
  transcode: vi.fn(),
}));
vi.mock("./segmentWorker", () => ({
  inWorker: (
    _file: File,
    _signal: AbortSignal,
    run: (worker: object) => Promise<unknown>,
  ) => run({ encode, transcode }),
}));
vi.mock("../api/generated/client", async (original) => ({
  ...(await original<object>()),
  beginPlayback: vi.fn(
    async (_source: string, { height }: { height: number }) => ({
      id: String(height),
    }),
  ),
  commit: vi.fn(async () => {}),
  cancel: vi.fn(async () => {}),
  getUploadUrl: (id: string, index: number) => id + "/" + index,
}));
vi.mock("../vault/keys", () => ({
  keys: () => ({
    part: async () => new ArrayBuffer(16),
    seal: async () => "sealed",
  }),
}));
vi.mock("../transfer/sendPart", () => ({ sendPart: vi.fn(async () => {}) }));

const plans = ([360, 720] as const).map((height) => ({
  height,
  plan: {
    duration: 4,
    sourceHeight: 1080,
    bytes: 10,
    codecs: "avc",
    audio: false,
    segments: 1,
    profile: { maxHeight: height, bitrate: 800000 },
  },
}));
const file = new File([], "example.mp4");
const signal = new AbortController().signal;
type Save = (i: number, part: ArrayBuffer, index: number) => Promise<void>;
function mockEncode() {
  vi.stubGlobal("navigator", { hardwareConcurrency: 8 });
  encode.mockImplementationOnce(
    async (_input, _profiles, _downscale, save: Save) => {
      for (const index of [0, 1])
        await Promise.all(
          [0, 1].map((i) => save(i, new ArrayBuffer(1), index)),
        );
      return [4];
    },
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(sendPart).mockReset();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

test("decode together during upload and reserve separate tickets only after publication", async () => {
  mockEncode();
  let publish!: (version: string) => void;
  const original = new Promise<string>((resolve) => {
    publish = resolve;
  });
  const report = vi.fn<(n: number, completed?: number[]) => void>();
  const result = runCopyPlans(original, plans, file, signal, report);
  expect(encode).toHaveBeenCalledOnce();
  expect(encode.mock.calls[0]![1]).toHaveLength(2);
  expect(beginPlayback).not.toHaveBeenCalled();
  publish("original");
  expect((await result).completed).toEqual([360, 720]);
  expect(commit).toHaveBeenCalledTimes(2);
  expect(sendPart).toHaveBeenCalledTimes(4);
  expect(report).toHaveBeenLastCalledWith(1, [360, 720]);
  const values = report.mock.calls.map(([n]) => n);
  expect(values).toEqual(values.toSorted((a, b) => a - b));
});

test("a failed upload cancels only its own copy without encoding it again", async () => {
  mockEncode();
  // Hashing completes in either order. Fail the intended ticket by URL.
  vi.mocked(sendPart).mockImplementation(async (url) => {
    if (url === "360/0") throw Error("offline");
  });
  const outcome = await runCopyPlans("source", plans, file, signal, vi.fn());
  expect(outcome.completed).toEqual([720]);
  expect(cancel).toHaveBeenCalledExactlyOnceWith("360");
  expect(commit).toHaveBeenCalledOnce();
  expect(transcode).not.toHaveBeenCalled();
});

test("low concurrency uses one target at a time and a codec failure falls back", async () => {
  vi.stubGlobal("navigator", { hardwareConcurrency: 2 });
  encode.mockResolvedValue(null);
  transcode.mockResolvedValue([4]);
  const result = await runCopyPlans("source", plans, file, signal, vi.fn());
  expect(result.completed).toEqual([360, 720]);
  expect(encode.mock.calls.map((call) => call[1].length)).toEqual([1, 1]);
  expect(transcode).toHaveBeenCalledTimes(2);
});

test("prefer hardware only when the requested AVC profile can be encoded", async () => {
  const check = vi
    .mocked(canEncodeVideo)
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(false)
    .mockRejectedValueOnce(Error());
  expect(await acceleration(1280, 720, 2500000)).toBe("prefer-hardware");
  expect(check).toHaveBeenCalledWith("avc", {
    width: 1280,
    height: 720,
    bitrate: 2500000,
    frameRate: 30,
    hardwareAcceleration: "prefer-hardware",
  });
  expect(await acceleration(1280, 720, 2500000)).toBeUndefined();
  expect(await acceleration(1280, 720, 2500000)).toBeUndefined();
});

test("failed original publication leaves no tickets or partial copies", async () => {
  mockEncode();
  const source = Promise.reject(Error("original failed"));
  await expect(
    runCopyPlans(source, plans, file, signal, vi.fn()),
  ).rejects.toThrow("original failed");
  expect(beginPlayback).not.toHaveBeenCalled();
  expect(sendPart).not.toHaveBeenCalled();
  expect(commit).not.toHaveBeenCalled();
});

test("discard partial tickets before retrying the default codec", async () => {
  vi.stubGlobal("navigator", { hardwareConcurrency: 8 });
  encode.mockImplementationOnce(
    async (_input, _profiles, _downscale, save: Save) => {
      await save(0, new ArrayBuffer(1), 0);
      return "CONVERSION_RUN";
    },
  );
  transcode.mockResolvedValue([4]);
  const result = await runCopyPlans("source", plans, file, signal, vi.fn());
  expect(result.completed).toEqual([360, 720]);
  expect(cancel).toHaveBeenCalledExactlyOnceWith("360");
  expect(cancel).toHaveBeenCalledBefore(transcode);
  expect(encode).toHaveBeenCalledOnce();
  expect(beginPlayback).toHaveBeenCalledTimes(3);
});

test("cancelling one target keeps its sibling running", async () => {
  mockEncode();
  const result = await runCopyPlans(
    "source",
    plans,
    file,
    signal,
    vi.fn(),
    (rows) => {
      const first = rows[0]!;
      if (first.state === "waiting") first.cancel();
    },
  );
  expect(result.completed).toEqual([720]);
  expect(beginPlayback).toHaveBeenCalledOnce();
  expect(commit).toHaveBeenCalledOnce();
  expect(transcode).not.toHaveBeenCalled();
});

test("retry a shared codec failure in software before reserving either copy", async () => {
  encode.mockResolvedValueOnce("CONVERSION_RUN");
  mockEncode();
  const engines = new Set<string>();
  const result = await runCopyPlans(
    "source",
    plans,
    file,
    signal,
    vi.fn(),
    (rows) => {
      for (const row of rows)
        if (row.first === "CONVERSION_RUN") engines.add(row.engine);
    },
  );
  expect(result.completed).toEqual([360, 720]);
  expect(encode.mock.calls.map((call) => call[4])).toEqual([false, true]);
  expect(engines).toContain("WebCodecs · 소프트웨어");
  expect(beginPlayback).toHaveBeenCalledTimes(2);
  expect(transcode).not.toHaveBeenCalled();
});

test("only suggest a secure origin when WebCodecs is missing on an insecure page", () => {
  vi.stubGlobal("isSecureContext", false);
  expect(reason("WEBCODECS_MISSING")).toContain("localhost");
  expect(reason("AVC_UNSUPPORTED")).toBe("H.264 인코딩 미지원");
  vi.stubGlobal("isSecureContext", true);
  expect(reason("WEBCODECS_MISSING")).not.toContain("localhost");
});
