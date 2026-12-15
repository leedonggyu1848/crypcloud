import { setCsrf } from "../api/http";
import { expect, test, vi } from "vitest";
import { configureDiagnostics, consentToDiagnostics } from "../api/diagnostics";
import { runCopyPlans, type CopyPlan } from "./runCopyPlans";
const { transcode, part, put, commit } = vi.hoisted(() => ({
  transcode: vi.fn(),
  part: vi.fn(async () => new ArrayBuffer(1)),
  put: vi.fn(async () => {}),
  commit: vi.fn(async () => {}),
}));
vi.mock("../api/generated/client", async (original) => ({
  ...(await original<object>()),
  beginPlayback: async () => ({ id: "secret" }),
  commit,
  cancel: async () => {},
}));
vi.mock("../vault/keys", () => ({
  keys: () => ({ part, seal: async () => "private" }),
}));
vi.mock("../transfer/sendPart", () => ({ sendPart: put }));
vi.mock("./segmentWorker", () => ({
  inWorker: (
    _file: File,
    _signal: AbortSignal,
    run: (worker: object) => Promise<void>,
  ) =>
    run({
      transcode,
      encode: async () => null,
      start: async () => ({ durations: [4], init: new ArrayBuffer(1) }),
      next: async () => new ArrayBuffer(1),
    }),
}));

const plan = {
  duration: 4,
  bytes: 12,
  sourceHeight: 720,
  codecs: "vp9",
  audio: false,
};
const quality: CopyPlan = {
  height: 360,
  plan: { ...plan, segments: 1, profile: { maxHeight: 360, bitrate: 800000 } },
};
const base: CopyPlan = { height: undefined, plan };

test("one outcome per quality without waiting for a stalled diagnostics POST", async () => {
  const now = vi.spyOn(performance, "now").mockReturnValue(0);
  const fetcher = vi.fn(() => new Promise<Response>(() => {}));
  vi.stubGlobal("fetch", fetcher);
  setCsrf("csrf", "member");
  configureDiagnostics(true);
  consentToDiagnostics(true);
  async function check(copy: CopyPlan, first: string, site = first) {
    fetcher.mockClear();
    const progress = vi.fn();
    const outcome = await runCopyPlans(
      "private",
      [copy],
      new File([], "private"),
      new AbortController().signal,
      progress,
    );
    expect(progress).toHaveBeenLastCalledWith(1, outcome.completed);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      "/api/telemetry",
      expect.objectContaining({ body: JSON.stringify({ v: 2, first, site }) }),
    );
  }
  transcode.mockResolvedValueOnce("SEGMENT_TIME");
  await check(quality, "SEGMENT_TIME", "FFMPEG_RECOVERED");
  now.mockReturnValue(6000);
  transcode.mockResolvedValueOnce("CONVERSION_RUN");
  await check(
    { ...quality, plan: { ...quality.plan, bytes: 1e9 } },
    "CONVERSION_RUN",
    "FFMPEG_MEMORY",
  );
  now.mockReturnValue(12000);
  part.mockRejectedValueOnce(Error("private"));
  await check(base, "COPY_ENCRYPT");
  now.mockReturnValue(18000);
  put.mockRejectedValueOnce(Error("offline"));
  await check(base, "COPY_UPLOAD");
  expect(commit).toHaveBeenCalledOnce();
  configureDiagnostics(false);
  setCsrf("");
});
