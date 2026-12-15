import { expect, test, vi } from "vitest";
import type { KeyWorker } from "../vault/crypto.worker";
import {
  renditionProfiles,
  renditionSchema,
  renditionScopes,
} from "./renditions";

const expose = vi.hoisted(() => vi.fn<(worker: KeyWorker) => void>());
vi.mock("comlink", () => ({ expose, transfer: (data: ArrayBuffer) => data }));

test("profile suggestions omit upscaling and estimate the selected tracks", () => {
  expect(renditionProfiles(359, 10, true)).toEqual([]);
  expect(
    renditionProfiles(720, 10, false).map((p) => p.estimatedBytes),
  ).toEqual([1_000_000, 3_125_000]);
  expect(
    renditionProfiles(2160, 10, true).map((p) => p.estimatedBytes),
  ).toEqual([1_160_000, 3_285_000, 6_410_000]);
  expect(renditionProfiles(1080, Infinity, true)).toEqual([]);
});

test("manifest and part keys bind source, quality and copy while legacy keys stay readable", async () => {
  await import("../vault/crypto.worker");
  const worker = expose.mock.calls[0]![0];
  const vault = crypto.randomUUID();
  const key = await worker.generate(vault, "");
  await worker.unlock(new File([key], "key"), vault, undefined, "");
  const id = crypto.randomUUID();
  const source = crypto.randomUUID();
  const salt = btoa("s".repeat(32));
  const context = {
    ...renditionSchema.parse({ id, height: 720, size: 42 }),
    source,
  };
  const bytes = new Uint8Array([1, 2, 3]).buffer;
  const cipher = await worker.part("encrypt", context, salt, 1, bytes);
  const scope = renditionScopes(context).manifest;
  expect(renditionScopes(context)).toEqual({
    manifest: `rendition/${source}/720/${id}/manifest`,
    parts: `rendition/${source}/720/${id}/parts`,
  });
  const sealed = await worker.seal(scope, "playlist");
  expect(await worker.open(scope, sealed)).toBe("playlist");
  expect(await worker.part("decrypt", context, salt, 1, cipher)).toEqual(bytes);
  for (const wrong of [
    { ...context, source: crypto.randomUUID() },
    { ...context, id: crypto.randomUUID() },
    { ...context, height: 360 as const },
    { ...context, height: 0 as const },
  ]) {
    await expect(
      worker.part("decrypt", wrong, salt, 1, cipher),
    ).rejects.toThrow();
    await expect(
      worker.open(renditionScopes(wrong).manifest, sealed),
    ).rejects.toThrow();
  }
  const legacy = { source, id, height: 0 as const };
  const old = await worker.part("encrypt", id, salt, 1, bytes);
  expect(await worker.part("decrypt", legacy, salt, 1, old)).toEqual(bytes);
  expect(renditionScopes(legacy)).toEqual({
    manifest: "playback/" + id,
    parts: "original/" + id,
  });
});
