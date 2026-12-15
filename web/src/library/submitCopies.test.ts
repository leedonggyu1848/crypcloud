import { afterEach, expect, test, vi } from "vitest";
import { packageVideo } from "../media/packageVideo";
import { originalBytes } from "../transfer/originalReader";
import { data } from "./libraryFixture";

vi.mock("../media/packageVideo", () => ({ packageVideo: vi.fn() }));
vi.mock("../transfer/originalReader", () => ({ originalBytes: vi.fn() }));
const item = { ...data.files[0]!, display: "movie.mp4", mime: "video/mp4" };
const input = { size: item.size, mime: item.mime, read: vi.fn() };
const plan = {
  sourceHeight: 1080,
  codecs: "avc",
  audio: false,
  duration: 10,
  bytes: 100,
};
const choices = ([undefined, 360, 720, 1080] as const).map((height) => ({
  height,
  plan,
}));
async function setup() {
  vi.stubGlobal("window", new EventTarget());
  const { submitSelected } = await import("./submitCopies");
  const { cancelCopyJob, useCopyJobs } = await import("./copyJobs");
  useCopyJobs.setState({ jobs: [] });
  const job = () => useCopyJobs.getState().jobs[0]!;
  const done = new Promise<void>((resolve) => {
    window.addEventListener("copy-job-finished", () => resolve(), {
      once: true,
    });
  });
  return { submitSelected, cancelCopyJob, useCopyJobs, job, done };
}

afterEach(() => {
  vi.resetAllMocks();
});

test("stored copies share one reader and run in order through a middle failure", async () => {
  vi.mocked(originalBytes).mockResolvedValueOnce(input);
  let release!: () => void;
  const base = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.mocked(packageVideo)
    .mockImplementationOnce(async (_file, _source, _signal, progress) => {
      progress(0.75);
      await base;
    })
    .mockRejectedValueOnce(Error("quota"))
    .mockResolvedValueOnce(undefined);
  const { submitSelected, job, done } = await setup();
  submitSelected(item, choices, [720, 0, 360]);
  await Promise.resolve();
  expect(packageVideo).toHaveBeenCalledTimes(1);
  expect(job().progress).toBe(0.25);
  release();
  await done;
  expect(
    vi
      .mocked(packageVideo)
      .mock.calls.map(([file, version, , , , height]) => [
        file,
        version,
        height,
      ]),
  ).toEqual([
    [input, item.version, undefined],
    [input, item.version, 360],
    [input, item.version, 720],
  ]);
  expect(job()).toMatchObject({
    heights: [0, 360, 720],
    completed: [0, 720],
    progress: 1,
    state: "failed",
    error: "일부 화질을 생성하지 못했습니다.",
  });
  expect(originalBytes).toHaveBeenCalledTimes(1);
  expect(vi.mocked(originalBytes).mock.calls[0]?.[1].aborted).toBe(true);
});

test("cancelling after a publication retains the base and closes the reader before another encode", async () => {
  vi.mocked(originalBytes).mockResolvedValueOnce(input);
  const { submitSelected, job, done, useCopyJobs, cancelCopyJob } =
    await setup();
  const unsubscribe = useCopyJobs.subscribe(() => {
    if (job().state === "running" && job().completed.length)
      cancelCopyJob(job().id);
  });
  try {
    submitSelected(item, choices, [0, 720]);
    await done;
  } finally {
    unsubscribe();
  }
  expect(packageVideo).toHaveBeenCalledTimes(1);
  expect(job()).toMatchObject({
    state: "cancelled",
    completed: [0],
    progress: 0.5,
  });
  expect(vi.mocked(originalBytes).mock.calls[0]?.[1].aborted).toBe(true);
});

test("plain jobs submit once and keep published heights if polling fails", async () => {
  const { submitSelected, job, done } = await setup();
  vi.useFakeTimers();
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({
        job: crypto.randomUUID(),
        state: "running",
        progress: 0.5,
        completed: [0],
      }),
    )
    .mockRejectedValue(new TypeError("offline"));
  vi.stubGlobal("fetch", send);
  try {
    submitSelected({ ...item, mode: "PLAIN" }, choices, [720, 0]);
    await vi.runAllTimersAsync();
    await done;
    expect(send.mock.calls.map(([, init]) => init?.method)).toEqual([
      "POST",
      "GET",
      "GET",
      "GET",
      "GET",
    ]);
    expect(send.mock.calls[0]?.[1]?.body).toBe(JSON.stringify([0, 720]));
    expect(originalBytes).not.toHaveBeenCalled();
    expect(packageVideo).not.toHaveBeenCalled();
    expect(job()).toMatchObject({
      state: "failed",
      completed: [0],
      progress: 0.5,
      error: "서버 작업이 계속될 수 있습니다. 파일 정보에서 사본을 확인하세요.",
    });
  } finally {
    vi.useRealTimers();
  }
});
