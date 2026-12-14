import { beforeAll, expect, test, vi } from "vitest";
import type { KeyWorker } from "./crypto.worker";
import type { Item } from "../api/schemas";
import { openInfo, openManifest, sealManifest } from "./original";
import { packName, paddedSize, unpackName } from "./padding";

const expose = vi.hoisted(() => vi.fn<(worker: KeyWorker) => void>());
vi.mock("comlink", () => ({ expose }));
vi.mock("./keys", () => ({ keys: () => worker }));
let worker: KeyWorker;
beforeAll(async () => {
  await import("./crypto.worker");
  worker = expose.mock.calls[0]![0];
  const vault = crypto.randomUUID();
  await worker.unlock(
    new File([await worker.generate(vault, "")], "key"),
    vault,
    undefined,
    "",
  );
});
const file: Item = {
  id: crypto.randomUUID(),
  version: crypto.randomUUID(),
  mode: "ENCRYPTED",
  name: "legacy",
  mime: "text/plain",
  size: 7,
  folderId: null,
  revision: 1,
  thumbnail: false,
  modified: "today",
  trashed: null,
  playback: null,
  favorite: false,
};
const { version } = file;
const salt = btoa("a".repeat(32));
const plan = JSON.stringify({ salt, ranges: [{ first: 0, salt }] });

test("fixed byte frames preserve UTF-8, reject overflow and authenticate their format", async () => {
  for (const name of [
    "a",
    "한글📦",
    "\uFEFF" + "x".repeat(1019),
    "😀".repeat(255) + "ab",
  ]) {
    const envelope = await worker.sealDisplay(file.id, version, name);
    expect(envelope).toHaveLength(1490);
    expect(await worker.openDisplay(file.id, 1, envelope)).toBe(name);
    await expect(
      worker.openDisplay(file.id, 1, envelope.replace("u2.", "u1.")),
    ).rejects.toThrow();
    expect(await worker.sealDisplay(file.id, 2, name)).toHaveLength(1453);
  }
  expect(() => packName("😀".repeat(256))).toThrow();
  const bad = packName("a");
  new Uint8Array(bad)[3] = 1;
  expect(() => unpackName(bad)).toThrow();
  new DataView(bad).setUint16(0, 1023);
  expect(() => unpackName(bad)).toThrow();
});

test("authenticate the private header, storage bucket, key plan and legacy manifest", async () => {
  const a = await sealManifest(version, 0, "text/plain", plan);
  const b = await sealManifest(version, 65536, "application/x-longer", plan);
  expect(a.length).toBe(b.length);
  const sealedInfo = a.slice(3, 584);
  const item = { ...file, sealedInfo, size: 65536 };
  expect(await openManifest(item, a)).toMatchObject({
    size: 0,
    mime: "text/plain",
    salt,
  });
  await expect(
    openManifest(item, a.slice(0, 585) + b.slice(585)),
  ).rejects.toThrow();
  await expect(openManifest({ ...item, size: 65537 }, a)).rejects.toThrow();
  await expect(
    openInfo(crypto.randomUUID(), 65536, sealedInfo),
  ).rejects.toThrow();
  for (const [padding, size] of [
    [2, 1],
    [1, -1],
    [1, 65537],
    [1, 1.5],
  ]) {
    const header = JSON.stringify({ padding, size, mime: "text/plain" }).padEnd(
      384,
    );
    await expect(
      openInfo(version, 65536, await worker.seal("info/2/" + version, header)),
    ).rejects.toThrow();
  }
  const old = await worker.seal(
    "manifest/" + version,
    JSON.stringify({ ...file, salt }),
  );
  expect(await openManifest(file, old)).toMatchObject({
    size: file.size,
    mime: file.mime,
  });
});

test("padding respects empty, bucket and part boundaries", () => {
  const mib = 1024 ** 2;
  expect(
    [
      0,
      1,
      65535,
      65536,
      65537,
      mib - 1,
      mib,
      mib + 1,
      4 * mib - 1,
      4 * mib,
      4 * mib + 1,
      2 ** 40,
    ].map(paddedSize),
  ).toEqual([
    65536,
    65536,
    65536,
    65536,
    131072,
    mib,
    mib,
    2 * mib,
    4 * mib,
    4 * mib,
    5 * mib,
    2 ** 40,
  ]);
  expect(() => paddedSize(2 ** 40 + 1)).toThrow();
});
