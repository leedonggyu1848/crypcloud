import { test, expect, type Page } from "@playwright/test";
import { prepare } from "./prepare.ts";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { z } from "zod";
import { snapshotSchema } from "../src/api/schemas.ts";
test.use({ channel: "chrome" });
test.describe.configure({ timeout: 60000 });
const origin = process.env.E2E_ORIGIN!;
const click = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true }).click();

async function library(p: Page) {
  return snapshotSchema.parse(
    await (await p.request.get(origin + "/api/library")).json(),
  );
}

function canEncodeAudio(p: Page) {
  return p.evaluate(
    async () =>
      typeof AudioEncoder !== "undefined" &&
      (
        await AudioEncoder.isConfigSupported({
          codec: "mp4a.40.2",
          sampleRate: 48000,
          numberOfChannels: 2,
          bitrate: 128000,
        })
      ).supported,
  );
}

test("encrypted silent VP9 publishes a protected copy, seeks and preserves original", async ({
  page: p,
}, info) => {
  await prepare(p);
  const path = info.outputPath("silent.webm");
  sample(path, "libvpx-vp9", 12);
  await verifyEncrypted(p, path, "silent.webm", /vp9.*무음.*H\.264.*변환/);
});

test("encrypted VP9 and Opus playback seeks and preserves original", async ({
  page: p,
}, info) => {
  test.setTimeout(90000);
  await prepare(p);
  test.skip(!(await canEncodeAudio(p)), "AAC encoder unavailable");
  const path = info.outputPath("audio.webm");
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=320x180:rate=24",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440",
    "-t",
    "12",
    "-c:v",
    "libvpx-vp9",
    "-speed",
    "8",
    "-threads",
    "4",
    "-c:a",
    "libopus",
    path,
  ]);
  await verifyEncrypted(p, path, "audio.webm", /vp9.*opus.*H\.264.*변환/);
});

async function verifyEncrypted(
  p: Page,
  path: string,
  name: string,
  advice: RegExp,
) {
  const uploads = new Map<string, Buffer>();

  const original = await readFile(path);
  const leaks: string[] = [];
  p.on("request", (r) => {
    if (r.method() !== "PUT") return;
    const body = r.postDataBuffer();
    if (body) uploads.set(new URL(r.url()).pathname, body);
    if (
      r.url().includes("thumbnail") ||
      body?.includes(original.subarray(0, 64)) ||
      ["ftyp", "moof", "styp"].includes(body?.toString("ascii", 4, 8) ?? "")
    )
      leaks.push(r.url());
  });
  await select(p, path);
  await expect(p.getByText(advice)).toBeVisible();
  await click(p, "1개 업로드");
  await expect(p.getByRole("dialog")).toHaveCount(0, { timeout: 30000 });
  const { files } = await library(p);
  expect(files).toHaveLength(1);
  const item = files[0]!;
  expect(item).toMatchObject({ mode: "ENCRYPTED", thumbnail: false });
  expect(item.name).not.toContain(name);
  expect(item.playback).toBeTruthy();
  expect(item.playback).not.toBe(item.version);
  for (const [id, count] of [
    [item.version, 1],
    [item.playback, 4],
  ] as const) {
    const base = origin + "/api/versions/" + id;
    const description = await p.request.get(base);
    expect(description.ok()).toBe(true);
    const { digests } = z
      .object({
        manifest: z.string().regex(/^[A-Za-z0-9+/]{43}=\.[A-Za-z0-9+/]+=*$/),
        digests: z.array(z.string()).length(count),
      })
      .parse(await description.json());
    for (const index of digests.keys()) {
      const part = uploads.get("/api/uploads/" + id + "/parts/" + index);
      expect(part?.length).toBeGreaterThan(16);
      expect(createHash("sha256").update(part!).digest("hex")).toBe(
        digests[index],
      );
      expect(
        (await (await p.request.get(base + "/parts/" + index)).body()).equals(
          part!,
        ),
      ).toBe(true);
    }
  }
  expect(uploads.get("/api/uploads/" + item.version + "/parts/0")?.length).toBe(
    original.length + 16,
  );
  expect(uploads.size).toBe(5);
  expect(leaks).toEqual([]);
  await p.getByText(name, { exact: true }).first().click();
  await click(p, "재생");
  const video = p.locator("video");
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeGreaterThan(0);
  for (const t of [8.5, 1.25, 5]) {
    await video.evaluate((v: HTMLVideoElement, time) => {
      v.pause();
      v.currentTime = time;
    }, t);
    await expect
      .poll(() =>
        video.evaluate((v: HTMLVideoElement) =>
          !v.seeking && v.readyState >= 2 ? v.currentTime : -1,
        ),
      )
      .toBeCloseTo(t, 1);
  }
  await p.keyboard.press("Escape");
  await p.getByText(name, { exact: true }).first().click();
  await p.evaluate(() => Reflect.deleteProperty(window, "showSaveFilePicker"));
  const download = p.waitForEvent("download");
  await click(p, "다운로드");
  expect((await readFile(await (await download).path())).equals(original)).toBe(
    true,
  );
}

function sample(path: string, codec: string, seconds: number, audio = false) {
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=160x90:rate=10",
    ...(audio
      ? ["-f", "lavfi", "-i", "sine=frequency=440", "-c:a", "aac"]
      : []),
    "-t",
    String(seconds),
    "-c:v",
    codec,
    "-threads",
    "4",
    "-g",
    "40",
    ...(audio ? ["-preset", "ultrafast", "-ar", "48000"] : []),
    path,
  ]);
}

async function select(p: Page, path: string) {
  await click(p, "업로드");
  await p.locator("input[type=file]").setInputFiles(path);
  await p.getByRole("switch").check();
}

test("unsupported MPEG-4 Visual and compatible AVC/AAC", async ({
  page: p,
}, info) => {
  await prepare(p);
  const bad = info.outputPath("unsupported.mp4"),
    good = info.outputPath("compatible.mp4");
  sample(bad, "mpeg4", 1);
  sample(good, "libx264", 9, true);
  await select(p, bad);
  await expect(p.getByText(/원본만 저장/)).toBeVisible();
  await p.locator("input[type=file]").setInputFiles(good);
  await expect(p.getByText(/재인코딩 없음/)).toBeVisible();
  await click(p, "1개 업로드");
  await expect(p.getByRole("dialog")).toHaveCount(0);
  expect((await library(p)).files[0]?.playback).toBeTruthy();
  await p.getByText("compatible.mp4", { exact: true }).first().click();
  await click(p, "재생");
  await expect
    .poll(() =>
      p.locator("video").evaluate((v: HTMLVideoElement) => v.currentTime),
    )
    .toBeGreaterThan(0.2);
});

test("cancel stops a pending playback upload without deleting the source", async ({
  page: p,
}, info) => {
  await prepare(p);
  const path = info.outputPath("silent.webm");
  sample(path, "libvpx", 9);
  await select(p, path);
  await expect(p.getByText(/무음.*H.264/)).toBeVisible();
  const pending = p.waitForRequest("**/parts/1");
  await p.route("**/parts/1", () => {
    /* Hold until the browser aborts the request. */
  });
  await click(p, "1개 업로드");
  await pending;
  const cancelled = p.waitForResponse(
    (r) =>
      r.request().method() === "DELETE" && r.url().includes("/api/uploads/"),
  );
  await p.click('[title="취소"]');
  expect((await cancelled).ok()).toBe(true);
  await expect(p.getByRole("alert")).toContainText("사본 생성을 취소");
  const { files } = await library(p);
  expect(files).toHaveLength(1);
  expect(files[0]?.playback).toBeNull();
});

test("long silent WebM has aligned keyframes at beginning, midpoint and end", async ({
  page: p,
}, info) => {
  test.setTimeout(120000);
  await prepare(p);
  const path = info.outputPath("long.webm");
  sample(path, "libvpx", 121);
  await select(p, path);
  await p.locator("select").last().selectOption("plain");
  await expect(p.getByText(/무음.*H.264/)).toBeVisible();
  await click(p, "1개 업로드");
  await expect(p.getByRole("dialog")).toHaveCount(0, { timeout: 90000 });
  const { files } = await library(p);
  const copy = files[0]?.playback;
  expect(copy).toBeTruthy();
  const part = async (i: number) =>
    (
      await p.request.get(origin + "/api/versions/" + copy + "/parts/" + i)
    ).body();
  const init = await part(0);
  for (const i of [1, 2, 15, 31]) {
    const output = execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "packet=pts_time,flags",
        "-of",
        "csv=p=0",
        "-i",
        "pipe:0",
      ],
      { input: Buffer.concat([init, await part(i)]) },
    ).toString();
    expect(output.startsWith(((i - 1) * 4).toFixed(6) + ",K")).toBe(true);
  }
});

test("AVC and AAC fragment timestamps stay within one frame", async ({
  page: p,
}, info) => {
  await prepare(p);
  test.skip(!(await canEncodeAudio(p)), "AAC encoder unavailable");
  const path = info.outputPath("audio.mp4");
  sample(path, "libvpx-vp9", 11, true);
  await select(p, path);
  await p.locator("select").last().selectOption("plain");
  await expect(p.getByText(/vp9.*aac.*H.264.*변환/)).toBeVisible();
  await click(p, "1개 업로드");
  await expect(p.getByRole("dialog")).toHaveCount(0, { timeout: 20000 });
  const copy = (await library(p)).files[0]?.playback;
  expect(copy).toBeTruthy();
  const part = async (i: number) =>
    (
      await p.request.get(origin + "/api/versions/" + copy + "/parts/" + i)
    ).body();
  const init = await part(0);
  for (const i of [1, 2, 3]) {
    const lines = execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "stream=codec_name,start_time",
        "-of",
        "csv=p=0",
        "-i",
        "pipe:0",
      ],
      { input: Buffer.concat([init, await part(i)]) },
    )
      .toString()
      .trim()
      .split("\n");
    expect(lines.map((line) => line.split(",")[0])).toEqual(["h264", "aac"]);
    for (const line of lines)
      expect(Math.abs(Number(line.split(",")[1]) - (i - 1) * 4)).toBeLessThan(
        1 / 30,
      );
  }
});

test("failed copy upload cancels the ticket and preserves the encrypted source", async ({
  page: p,
}, info) => {
  await prepare(p);
  const path = info.outputPath("failed.webm");
  sample(path, "libvpx", 9);
  await select(p, path);
  await expect(p.getByText(/무음.*H.264.*변환/)).toBeVisible();
  await p.route("**/parts/1", (r) => r.abort());
  const cancelled = p.waitForResponse(
    (r) =>
      r.request().method() === "DELETE" && r.url().includes("/api/uploads/"),
  );
  await click(p, "1개 업로드");
  expect((await cancelled).ok()).toBe(true);
  await expect(p.getByRole("alert")).toContainText("재생 사본 실패");
  const { files } = await library(p);
  expect(files).toHaveLength(1);
  expect(files[0]).toMatchObject({
    playback: null,
    mode: "ENCRYPTED",
    thumbnail: false,
  });
});
