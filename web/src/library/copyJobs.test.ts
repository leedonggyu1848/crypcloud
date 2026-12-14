import { expect, test, vi } from "vitest";
import { serverEncoding } from "../media/serverEncoding";

const item = {
  version: crypto.randomUUID(),
  display: "clip.mp4",
  mode: "ENCRYPTED",
} as const;
test("copy jobs retain published heights on failures and cancellation, and forget names on lock", async () => {
  vi.stubGlobal("window", new EventTarget());
  const { startCopyJob, clearEncryptedJobs, cancelCopyJob, useCopyJobs } =
    await import("./copyJobs");
  const jobs = () => useCopyJobs.getState().jobs;
  const finish = vi.fn();
  window.addEventListener("copy-job-finished", finish);
  startCopyJob(item, [360, 720], async () => [360]);
  startCopyJob({ ...item, mode: "PLAIN" }, [360], async () => [360]);
  startCopyJob(item, [360, 720], async (_signal, progress) => {
    progress(0.5, [360]);
    return [360, 720];
  });
  cancelCopyJob(jobs()[2]!.id);
  await Promise.resolve();
  expect(jobs().map((j) => j.state)).toEqual(["failed", "done", "cancelled"]);
  expect(jobs().map((j) => j.completed)).toEqual([[360], [360], [360]]);
  expect(finish).toHaveBeenCalledTimes(3);
  startCopyJob(item, [720], async () => [720]);
  clearEncryptedJobs();
  await Promise.resolve();
  expect(jobs().map((j) => j.encrypted)).toEqual([false]);
  expect(finish).toHaveBeenCalledTimes(3);
  window.dispatchEvent(new Event("session-reset"));
  expect(jobs()).toHaveLength(0);
});

test("retrying a status check does not enqueue a second job", async () => {
  vi.useFakeTimers();
  try {
    const job = crypto.randomUUID();
    const send = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ job, state: "queued", progress: 0, completed: [] }),
      )
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(
        Response.json({ job, state: "done", progress: 1, completed: [360] }),
      );
    vi.stubGlobal("fetch", send);
    const result = serverEncoding(
      item.version,
      [360],
      new AbortController().signal,
      vi.fn(),
    );
    await vi.runAllTimersAsync();
    expect(await result).toEqual([360]);
    expect(send).toHaveBeenCalledTimes(3);
    expect(send.mock.calls[1]?.[0]).toBe(send.mock.calls[2]?.[0]);
  } finally {
    vi.useRealTimers();
  }
});
