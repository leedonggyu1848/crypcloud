import { serverEncoding } from "../../../media/serverEncoding";
import { beforeEach, expect, test, vi } from "vitest";
import { packageVideo, type VideoOptions } from "../../../media/packageVideo";
import { generateCopies, selectedPlans } from "./generateCopies";
import { upload } from "../../../transfer/upload";
import { sendUploads } from "./sendUploads";
import type { UploadRow } from "./uploads";

vi.mock("../../../transfer/upload", () => ({ upload: vi.fn() }));
vi.mock("../../../media/thumbnail", () => ({ thumbnail: vi.fn() }));
vi.mock("../../../media/serverEncoding", () => ({ serverEncoding: vi.fn() }));
vi.mock("../../../media/packageVideo", () => ({ packageVideo: vi.fn() }));
const encode = vi.mocked(packageVideo);
const row: UploadRow = {
  file: new File([], "movie.mp4"),
  secure: true,
  heights: [720, 360, 1080],
  status: "대기",
};
const base = {
  sourceHeight: 1080,
  codecs: "avc",
  audio: false,
  duration: 10,
  bytes: 100,
};
const options: VideoOptions = {
  base,
  qualities: ([360, 720, 1080] as const).map((height) => ({
    height,
    plan: { ...base, profile: { maxHeight: height, bitrate: 1000000 } },
  })),
};
const source = crypto.randomUUID();
beforeEach(() => {
  vi.resetAllMocks();
});

test("only the chosen encodes run in profile order and a failed quality does not cancel its siblings", async () => {
  const report = vi.fn();
  encode
    .mockRejectedValueOnce(Error("quota"))
    .mockImplementationOnce(async (_file, _source, _signal, progress) => {
      progress(1);
    });
  const results = await generateCopies(
    { ...row, heights: [1080, 360] },
    options,
    source,
    new AbortController().signal,
    report,
  );
  expect(encode.mock.calls.map((args) => args[5])).toEqual([360, 1080]);
  expect(results).toEqual(["360p 실패", "1080p 완료"]);
  expect(report).toHaveBeenLastCalledWith(1);
});

test("cancellation preserves the earlier result and stops later encodes", async () => {
  const controller = new AbortController();
  encode.mockResolvedValueOnce(undefined).mockImplementationOnce(async () => {
    controller.abort();
    controller.signal.throwIfAborted();
  });
  await expect(
    generateCopies(row, options, source, controller.signal, vi.fn()),
  ).rejects.toThrow(/360p 완료.*추가 화질 생성을 취소/);
  expect(encode).toHaveBeenCalledTimes(2);
});

test("no explicit selection retains the single unlabelled copy", async () => {
  const signal = new AbortController().signal;
  await generateCopies(
    { ...row, heights: [] },
    options,
    source,
    signal,
    vi.fn(),
  );
  expect(encode).toHaveBeenCalledExactlyOnceWith(
    row.file,
    source,
    signal,
    expect.any(Function),
    base,
    undefined,
    undefined,
  );
});

test("per-file opt out wins over the batch plan and base copies are optional", () => {
  expect(selectedPlans({ ...row, skipCopy: true }, options)).toEqual([]);
  expect(
    selectedPlans({ ...row, includeBase: true, heights: [720] }, options).map(
      (p) => p.height,
    ),
  ).toEqual([undefined, 720]);
});

test("plain files submit all selected heights once and never enter the local encoder", async () => {
  const signal = new AbortController().signal;
  const progress = vi.fn();
  vi.mocked(serverEncoding).mockResolvedValueOnce([0, 360]);
  const result = await generateCopies(
    { ...row, secure: false, includeBase: true, heights: [360, 720] },
    options,
    source,
    signal,
    progress,
  );
  expect(serverEncoding).toHaveBeenCalledExactlyOnceWith(
    source,
    [0, 360, 720],
    signal,
    progress,
  );
  expect(encode).not.toHaveBeenCalled();
  expect(result).toEqual(["기본 MP4 완료", "360p 완료", "720p 실패"]);
});

test("encrypted uploads keep the base unlabelled and continue after a middle failure", async () => {
  const report = vi.fn();
  encode
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(Error("quota"))
    .mockImplementationOnce(async (_file, _source, _signal, progress) => {
      progress(0.5);
    });
  const results = await generateCopies(
    { ...row, includeBase: true, heights: [720, 360] },
    options,
    source,
    new AbortController().signal,
    report,
  );
  expect(encode.mock.calls.map((args) => args[5])).toEqual([
    undefined,
    360,
    720,
  ]);
  expect(report.mock.calls).toEqual([[1 / 3], [2 / 3], [2.5 / 3], [1]]);
  expect(results).toEqual(["360p 실패", "720p 완료"]);
});

test("cancelling immediately after publication keeps the original and skips later qualities", async () => {
  const controller = new AbortController();
  const update = vi.fn();
  vi.mocked(upload).mockResolvedValueOnce(source);
  encode.mockImplementationOnce(async () => controller.abort());
  const batch = {
    uploads: [row],
    plans: new Map([[row.file, options]]),
    folder: "",
    vaultId: crypto.randomUUID(),
    protectFolders: false,
    guard: vi.fn(),
  };
  await expect(
    sendUploads(batch, [], controller.signal, vi.fn(), update),
  ).rejects.toThrow("360p 완료 · 추가 화질 생성을 취소했습니다.");
  expect(update).toHaveBeenCalledWith([
    { ...row, status: "저장 완료", resumable: false },
  ]);
  expect(encode).toHaveBeenCalledTimes(1);
  expect(encode.mock.calls[0]?.[1]).toBe(source);
});

test("unknown server status shows the lookup hint without resubmitting", async () => {
  vi.mocked(serverEncoding).mockRejectedValueOnce(Error("offline"));
  const results = await generateCopies(
    { ...row, secure: false },
    options,
    source,
    new AbortController().signal,
    vi.fn(),
  );
  expect(results).toEqual([
    "서버 인코딩 상태를 확인할 수 없습니다. 파일 정보에서 추가 화질을 확인하세요.",
  ]);
  expect(serverEncoding).toHaveBeenCalledTimes(1);
  expect(encode).not.toHaveBeenCalled();
});

test("retry only the failed quality against the already published source", async () => {
  vi.stubGlobal("window", new EventTarget());
  const { useCopyJobs, clearEncryptedJobs } = await import("../../copyJobs");
  encode
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce(undefined);
  const signal = new AbortController().signal;
  await generateCopies(row, options, source, signal, vi.fn(), vi.fn());
  const [job] = useCopyJobs.getState().jobs;
  expect(job?.heights).toEqual([720]);
  encode.mockClear();
  job?.retry?.();
  await vi.waitFor(() =>
    expect(useCopyJobs.getState().jobs.at(-1)?.state).toBe("done"),
  );
  expect(encode).toHaveBeenCalledOnce();
  expect(encode.mock.calls[0]?.[1]).toBe(source);
  expect(encode.mock.calls[0]?.[5]).toBe(720);
  clearEncryptedJobs();
  expect(useCopyJobs.getState().jobs).toHaveLength(0);
});
