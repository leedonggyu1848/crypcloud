import { serverEncoding } from "../../../media/serverEncoding";
import { beforeEach, expect, test, vi } from "vitest";
import { packageVideo, type VideoOptions } from "../../../media/packageVideo";
import { generateCopies, selectedPlans } from "./generateCopies";
import type { UploadRow } from "./uploads";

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
  encode.mockReset();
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
  ).rejects.toThrow(/360p 완료.*사본 생성을 취소/);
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
