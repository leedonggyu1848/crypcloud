import type { Observe } from "../../../media/copyActivity";
import { serverEncoding } from "../../../media/serverEncoding";
import { beforeEach, expect, test, vi } from "vitest";
import { packageVideo, type VideoOptions } from "../../../media/packageVideo";
import { generateCopies } from "./generateCopies";
import { videoSelection } from "./videoSelection";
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
  status: "pending",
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
const available = new Map([[row.file, options]]);
function generate(
  input: UploadRow,
  signal: AbortSignal,
  report = vi.fn(),
  observe?: Observe,
) {
  const { selected } = videoSelection([input], available);
  return generateCopies(
    input,
    selected.get(input.file)!,
    source,
    signal,
    report,
    observe,
  );
}
beforeEach(() => {
  vi.resetAllMocks();
});

test("only the chosen encodes run in profile order and a failed quality does not cancel its siblings", async () => {
  const report = vi.fn();
  encode
    .mockRejectedValueOnce(Error("quota"))
    .mockImplementationOnce(async ({ progress }) => {
      progress(1);
    });
  const results = await generate(
    { ...row, heights: [1080, 360] },
    new AbortController().signal,
    report,
  );
  expect(encode.mock.calls.map(([copy]) => copy.height)).toEqual([360, 1080]);
  expect(results).toEqual({ warning: true, text: "360p 실패 · 1080p 완료" });
  expect(report).toHaveBeenLastCalledWith(1);
});

test("cancellation preserves the earlier result and stops later encodes", async () => {
  const controller = new AbortController();
  encode.mockResolvedValueOnce(undefined).mockImplementationOnce(async () => {
    controller.abort();
    controller.signal.throwIfAborted();
  });
  await expect(generate(row, controller.signal)).rejects.toThrow(
    /360p 완료.*추가 화질 생성을 취소/,
  );
  expect(encode).toHaveBeenCalledTimes(2);
});

test("no explicit selection retains the single unlabelled copy", async () => {
  const signal = new AbortController().signal;
  await generate({ ...row, heights: [] }, signal);
  expect(encode).toHaveBeenCalledOnce();
  const [{ progress, ...copy }] = encode.mock.calls[0]!;
  expect(progress).toBeTypeOf("function");
  expect(copy).toEqual({
    file: row.file,
    source,
    signal,
    plan: base,
    height: undefined,
    monitor: undefined,
  });
});

test("capacity includes exactly the selected qualities, excluding skipped files", () => {
  const skipped = { ...row, file: new File([], "skipped.mp4"), skipCopy: true };
  const chosen: UploadRow = { ...row, includeBase: true, heights: [720] };
  const { bytes, selected } = videoSelection(
    [skipped, chosen],
    new Map([...available, [skipped.file, options]]),
  );
  expect(selected.has(skipped.file)).toBe(false);
  expect(selected.get(row.file)?.map((p) => p.height)).toEqual([
    undefined,
    720,
  ]);
  expect(bytes).toBe(base.bytes * 2);
});

test("plain files submit all selected heights once and never enter the local encoder", async () => {
  const signal = new AbortController().signal;
  const progress = vi.fn();
  vi.mocked(serverEncoding).mockResolvedValueOnce([0, 360]);
  const result = await generate(
    { ...row, secure: false, includeBase: true, heights: [360, 720] },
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
  expect(result).toEqual({
    warning: true,
    text: "기본 MP4 완료 · 360p 완료 · 720p 실패",
  });
});

test("encrypted uploads keep the base unlabelled and continue after a middle failure", async () => {
  const report = vi.fn();
  encode
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(Error("quota"))
    .mockImplementationOnce(async ({ progress }) => {
      progress(0.5);
    });
  const results = await generate(
    { ...row, includeBase: true, heights: [720, 360] },
    new AbortController().signal,
    report,
  );
  expect(encode.mock.calls.map(([copy]) => copy.height)).toEqual([
    undefined,
    360,
    720,
  ]);
  expect(report.mock.calls).toEqual([[1 / 3], [2 / 3], [2.5 / 3], [1]]);
  expect(results).toEqual({ warning: true, text: "360p 실패 · 720p 완료" });
});

test("cancelling immediately after publication keeps the original and skips later qualities", async () => {
  const controller = new AbortController();
  const update = vi.fn();
  vi.mocked(upload).mockResolvedValueOnce(source);
  encode.mockImplementationOnce(async () => controller.abort());
  const batch = {
    uploads: [row],
    plans: videoSelection([row], available).selected,
    folder: "",
    vaultId: crypto.randomUUID(),
    protectFolders: false,
    guard: vi.fn(),
  };
  await expect(
    sendUploads(batch, [], controller.signal, vi.fn(), update),
  ).rejects.toThrow("360p 완료 · 추가 화질 생성을 취소했습니다.");
  expect(update).toHaveBeenCalledWith([
    { ...row, status: "saved", resumable: false },
  ]);
  expect(encode).toHaveBeenCalledTimes(1);
  expect(encode.mock.calls[0]?.[0].source).toBe(source);
});

test("unknown server status shows the lookup hint without resubmitting", async () => {
  vi.mocked(serverEncoding).mockRejectedValueOnce(Error("offline"));
  const results = await generate(
    { ...row, secure: false },
    new AbortController().signal,
  );
  expect(results).toEqual({
    warning: true,
    text: "서버 인코딩 상태를 확인할 수 없습니다. 파일 정보에서 추가 화질을 확인하세요.",
  });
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
  await generate(row, signal, vi.fn(), vi.fn());
  const [job] = useCopyJobs.getState().jobs;
  expect(job?.heights).toEqual([720]);
  encode.mockClear();
  job?.retry?.();
  await vi.waitFor(() =>
    expect(useCopyJobs.getState().jobs.at(-1)?.state).toBe("done"),
  );
  expect(encode).toHaveBeenCalledOnce();
  expect(encode.mock.calls[0]?.[0].source).toBe(source);
  expect(encode.mock.calls[0]?.[0].height).toBe(720);
  clearEncryptedJobs();
  expect(useCopyJobs.getState().jobs).toHaveLength(0);
});
