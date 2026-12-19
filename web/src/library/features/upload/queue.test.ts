import { expect, it, vi } from "vitest";
import type { Batch } from "../../uploadQueue";
import type { UploadNotice } from "./uploads";
import { createQueue } from "./queue";
import { sendUploads } from "./sendUploads";

vi.mock("./sendUploads", () => ({ sendUploads: vi.fn() }));

function batch(secure: boolean): Batch {
  return {
    uploads: [
      { file: new File(["contents"], "note.txt"), secure, status: "pending" },
    ],
    folder: "",
    protectFolders: false,
    vaultId: crypto.randomUUID(),
    guard: vi.fn(),
  };
}

function pending() {
  let done!: (result?: UploadNotice) => void;
  const promise = new Promise<UploadNotice | undefined>((resolve) => {
    done = resolve;
  });
  return { promise, done };
}

it("locking releases an unresponsive worker without letting a late reply displace a running plain transfer", async () => {
  const old = pending();
  const plain = pending();
  const send = vi
    .mocked(sendUploads)
    .mockReturnValueOnce(old.promise)
    .mockReturnValueOnce(plain.promise)
    .mockResolvedValue(undefined);
  const refetch = vi.fn(async () => {});
  const queue = createQueue({ folders: [], refetch });
  const next = batch(false);
  queue.submit(batch(true));
  queue.submit(batch(true));
  queue.submit(next);
  expect(send).toHaveBeenCalledTimes(1);
  queue.onLock();
  expect(send.mock.calls[0]![2].aborted).toBe(true);
  expect(send.mock.calls[1]![0]).toBe(next);
  const last = batch(false);
  queue.submit(last);
  old.done({ text: "stale", warning: true });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(send).toHaveBeenCalledTimes(2);
  expect(refetch).not.toHaveBeenCalled();
  expect(queue.store.getState().notice).toBeUndefined();
  expect(queue.store.getState().jobs.map((job) => job.state)).toEqual([
    "running",
    "queued",
  ]);
  plain.done();
  await vi.waitFor(() => expect(queue.store.getState().jobs).toHaveLength(0));
  expect(send.mock.calls[2]![0]).toBe(last);
  expect(refetch).toHaveBeenCalledTimes(2);
});
