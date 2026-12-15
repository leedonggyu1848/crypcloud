import { beforeAll, expect, test, vi } from "vitest";
import type { KeyWorker } from "./crypto.worker";
import type { Item } from "../api/schemas";
import { openInfo, openManifest, sealManifest, splitPadded } from "./original";
import { packName, paddedSize, unpackName } from "./padding";

const expose = vi.hoisted(() => vi.fn<(worker: KeyWorker) => void>());
vi.mock("comlink", () => ({ expose }));
vi.mock("./keys", () => ({ keys: () => worker }));
let worker: KeyWorker;
beforeAll(async () => {
  await import("./crypto.worker");
  worker = expose.mock.calls[0]![0];
  // A fixed key lets the original m2 example below stay decryptable.
  const vault = "00000000-0000-4000-8000-000000000071";
  const secret = btoa("k".repeat(32));
  await worker.unlock(
    new File([JSON.stringify({ format: 1, vault, secret })], "key"),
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
// Sealed by the original m2 writer: size 9, text/plain, the plan above.
const fixedVersion = "00000000-0000-4000-8000-000000000072";
const fixedInfo =
  "lh1PXxy6sZIsA0RLmVgRiuEs/S/tKosROYOd5oNbWlI=.e0RDYL1MFD765kLtgElCQti3f3NdsGCgKRJJn8+nY/woSS/3BakeDw0B+inMWlfSI+yHFnExUySybHoxi32sRJCSwUmRz3FcSCbERMiiLCxrsAAvXOGGkO0uiZNja84NJJnHt7W6wfIrqq9InaCiw2dBTwywiOq6N12CtT7zFaBZhhVIOsWBuvszEJ2D1TbPmHhm/l6ymz/QWoUeD7gOr3hvPANKHy2DYmw0JQbPg8nz+9B0OyP/X18QRDWL12DYuDHT30TU7m+l06fwVTCxNaXgvkaSWX7iD3lUuacK7+wFVGc7b7gqohmH+bwLnsf168bgGkXkXUdDRSwxpPSExlUkb2D50Ly83WRnA1Df3/GDJ5RthvPoRv38MAEFoWHW79Z8z04H29catb0hkIzRTyGDB/faPxHiAspnIW8ityh6ukiX0ytTzb+xwe8DaOy8G9fyWTMHv8+5orVfdAcn1B34iBneSrcs5+hITeMnpt4AI33IGRDXkLPudLwEHIyyWIHbcbbZArqZR8PVV4eO+g==";
const fixedBody =
  "YBktyBQsuOsb7QK/2yA+gYoU9N59589d2OnE48cXpHs=.RRmJqoh3tcOhrumkZtrudEEFFx6MIBoxhh4eUU8qSPbymiyx8anJ8QQfwb8YCrULdSc6QDMmhTTriOejcjOEl112TWMIdsMOXOJwmHLDAB3mq4gaq3BkckWvpfkgH6M2T+YtZO0Tv0d/qOaW/oYyWv11igzlJPhukKbZhkdscwOLR5TcuRAxQHD7BwoHWGymhLMHIDGN3cuvg/eZTGy9qtnTcOPCnc8j9BWxI7W3od/eI8lOgkUYPAt1hRj7kV83GLAIFNOTAP/yiyLTC6eWOSDde4rP/dVK50v0yO9h9OsOLSiTRUg/zJTrD4S1cEFifdEKRErEGq9BMIkn2Yvn2jeQYnthRRfaESA7vHr5jvfigeE2thBApOj/v4pfnts2GY3PbK0B5Qg5UqxaFO6TEAjoNYND9RxRlz5Wp996eQbYnc1ItTxAHgLq5FeQllqWdlmxhXOb9AV5KQScZ7I83c54igpOjw02yJ9ocDmaReooJsAG9PdHZs52wDocuGuiV++XEFwz+kaPstfHnOwvRYvITV4DkEKB4eHLxMXINqwLZCH+eXdLsSDMo52f+ZeMz2SHG8DS0XIKE1dcWlKbdTVTCHmTI4nTgVnkziXODo7X2eOCpnVxDoTSeMCD8eIh0on9rISpGyTgW9CwdVb1XzXBz5BgyN4KMtOGRoq9fhpYfvnaQpYbIMkJRmO7HFHb";
const fixed = "m2." + fixedInfo + "." + fixedBody;

test("the original m2 example keeps its list header and body boundaries", async () => {
  // The server lists characters 4..584 (1-based) and the body starts at index 585.
  expect([fixedInfo.length, fixed[584]]).toEqual([581, "."]);
  expect(splitPadded(fixed)).toEqual({ info: fixedInfo, body: fixedBody });
  const item = {
    ...file,
    version: fixedVersion,
    sealedInfo: fixedInfo,
    size: 65536,
  };
  expect(await openManifest(item, fixed)).toMatchObject({
    size: 9,
    mime: "text/plain",
    salt,
  });
  const sealed = await sealManifest(fixedVersion, 9, "text/plain", plan);
  expect(sealed).toHaveLength(fixed.length);
  expect(splitPadded(sealed).info).toHaveLength(581);
  const other = splitPadded(
    await sealManifest(fixedVersion, 65536, "image/png", plan),
  ).info;
  for (const [info, manifest] of [
    [fixedInfo.slice(1), "m2." + fixedInfo.slice(1) + "." + fixedBody],
    [fixedInfo + "A", "m2." + fixedInfo + "A." + fixedBody],
    [fixedInfo, "m2." + fixedInfo + "_" + fixedBody],
    [fixedInfo, "m2." + fixedInfo + "."],
    [fixedInfo, "m2." + fixedInfo],
    [other, "m2." + other + "." + fixedBody],
    [other, fixed],
  ]) {
    await expect(
      openManifest({ ...item, sealedInfo: info }, manifest!),
    ).rejects.toThrow();
  }
  await expect(openInfo(fixedVersion, 65536, fixedInfo + "=")).rejects.toThrow(
    "잘못된 파일 정보",
  );
});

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
