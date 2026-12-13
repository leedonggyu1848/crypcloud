import { expect, test, vi } from "vitest";
import type { KeyWorker } from "./crypto.worker";

const expose = vi.hoisted(() => vi.fn<(worker: KeyWorker) => void>());
vi.mock("comlink", () => ({ expose }));

test("display names authenticate file and source, with a fresh salt and IV for each attempt", async () => {
  await import("./crypto.worker");
  const worker = expose.mock.calls[0]![0];
  const vault = crypto.randomUUID();
  const file = crypto.randomUUID();
  const version = crypto.randomUUID();
  const key = await worker.generate(vault, "");
  await worker.unlock(new File([key], "key"), vault, undefined, "");
  const first = await worker.sealDisplay(file, 2, "label");
  const retry = await worker.sealDisplay(file, 2, "label");
  expect(first.split(".")[1]).not.toBe(retry.split(".")[1]);
  expect(first.split(".")[2]).not.toBe(retry.split(".")[2]);
  expect(await worker.openDisplay(file, 2, first)).toBe("label");
  await expect(worker.openDisplay(file, 3, first)).rejects.toThrow();
  await expect(
    worker.openDisplay(crypto.randomUUID(), 2, first),
  ).rejects.toThrow();
  const upload = await worker.sealDisplay(file, version, "initial");
  expect(await worker.openDisplay(file, 5, upload)).toBe("initial");
  await expect(
    worker.openDisplay(file, 5, upload.replace(version, crypto.randomUUID())),
  ).rejects.toThrow();
});
