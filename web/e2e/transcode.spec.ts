import { verifyDigests } from "./verifyDigests.ts";
import { observeUploads } from "./uploadBodies.ts";
import { sample, encodeOpusFixture } from "./transcodeFixtures.ts";
import { test, expect, type Page } from "@playwright/test";
import { prepare } from "./prepare.ts";
import { readFile } from "node:fs/promises";

import { execFileSync } from "node:child_process";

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

test("encrypted silent VP9 publishes a protected copy, seeks and preserves original", async ({
  page: p,
}, info) => {
  await prepare(p);
  const path = info.outputPath("silent.webm");
  sample(path, "libvpx-vp9", 12);
  await verifyEncrypted(p, path, "silent.webm", /vp9.*무음.*H\.264.*변환/);
});

for (const encoder of ["browser", "wasm-audio", "ffmpeg", "single-retry"]) {
  test(
    "encrypted VP9 and Opus seeks and preserves original via " + encoder,
    async ({ page: p }, info) => {
      test.setTimeout(90000);
      await prepare(p);
      expect(await p.evaluate(() => crossOriginIsolated)).toBe(true);
      const fallback = encoder === "ffmpeg" || encoder === "single-retry";
      const cores = new Set<string>();
      p.on("request", (r) => {
        if (/ffmpeg-core-.*\.wasm$/.test(r.url())) cores.add(r.url());
      });
      if (encoder === "single-retry") {
        await p.evaluate(() => {
          Object.defineProperty(navigator, "hardwareConcurrency", { value: 8 });
          Object.defineProperty(navigator, "deviceMemory", { value: 8 });
        });
        await p.route(/ffmpegMulti-.*\.js$/, (r) => r.abort());
      }
      if (encoder !== "browser") {
        const name = fallback ? "VideoEncoder" : "AudioEncoder";
        await p.route(/\/segment\.worker-.*\.js$/, async (route) => {
          const response = await route.fetch();
          await route.fulfill({
            response,
            body:
              "Reflect.deleteProperty(self,'" +
              name +
              "');\n" +
              (await response.text()),
          });
        });
      }
      const path = info.outputPath("audio.webm");
      encodeOpusFixture(path);
      await verifyEncrypted(
        p,
        path,
        "audio.webm",
        fallback ? /vp9.*opus.*H\.264.*FFmpeg/ : /vp9.*opus.*H\.264.*변환/,
      );
      expect(cores.size).toBe(fallback ? 1 : 0);
    },
  );
}
async function verifyEncrypted(
  p: Page,
  path: string,
  name: string,
  advice: RegExp,
) {
  const uploads = new Map<string, Buffer>();

  const original = await readFile(path);
  const leaks: string[] = [];
  await observeUploads(p, (url, body) => {
    uploads.set(new URL(url).pathname, body);
    if (
      url.includes("thumbnail") ||
      body.includes(original.subarray(0, 64)) ||
      ["ftyp", "moof", "styp"].includes(body.toString("ascii", 4, 8))
    )
      leaks.push(url);
  });
  await select(p, path);
  await expect(p.getByTitle(advice)).toBeVisible();
  await click(p, "1개 업로드");
  await expect(p.getByLabel("업로드 진행률")).toBeHidden({ timeout: 90000 });
  const { files } = await library(p);
  expect(files).toHaveLength(1);
  const item = files[0]!;
  expect(item).toMatchObject({ mode: "ENCRYPTED", thumbnail: false });
  expect(item.name).not.toContain(name);
  expect(item.playback).toBeTruthy();
  expect(item.playback).not.toBe(item.version);
  await verifyDigests(p, item, uploads);
  expect(uploads.get("/api/uploads/" + item.version + "/parts/0")?.length).toBe(
    item.size + 16,
  );
  expect(uploads.size).toBe(5);
  expect(leaks).toEqual([]);
  await p.getByText(name, { exact: true }).first().click();
  await click(p, "재생");
  await p.getByRole("combobox", { name: "화질" }).selectOption("auto");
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

async function select(p: Page, path: string) {
  await click(p, "업로드");
  await p.locator("input[type=file]").setInputFiles(path);
  await p.getByRole("switch").check();
}

test("MPEG-4 Visual uses FFmpeg and compatible AVC/AAC skips re-encoding", async ({
  page: p,
}, info) => {
  await prepare(p);
  const bad = info.outputPath("unsupported.mp4"),
    good = info.outputPath("compatible.mp4");
  sample(bad, "mpeg4", 1);
  sample(good, "libx264", 9, true);
  await select(p, bad);
  await expect(
    p.locator(".copy-details").getByTitle(/H\.264 변환 · FFmpeg/),
  ).toBeVisible();
  await p.locator("input[type=file]").setInputFiles(good);
  await expect(p.getByTitle(/재인코딩 없음/)).toBeVisible();
  await click(p, "1개 업로드");
  await expect(p.getByLabel("업로드 진행률")).toBeHidden({ timeout: 90000 });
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
  await expect(p.getByTitle(/무음.*H.264/)).toBeVisible();
  const pending = p.waitForRequest("**/parts/1");
  await p.route("**/parts/1", () => {
    /* Hold until the browser aborts the request. */
  });
  await click(p, "1개 업로드");
  await pending;
  await expect(p.getByLabel("원본 진행률")).toHaveJSProperty("value", 1);
  await expect(p.getByLabel("기본 MP4 진행률")).toBeVisible();
  await expect(p.getByTitle("기본 MP4 변환 취소")).toBeEnabled();
  const cancelled = p.waitForResponse(
    (r) =>
      r.request().method() === "DELETE" && r.url().includes("/api/uploads/"),
  );
  await p.click('[title="취소"]');
  expect((await cancelled).ok()).toBe(true);
  await expect(p.getByRole("alert")).toContainText("추가 화질 생성을 취소");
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
  await expect(p.getByTitle(/무음.*H.264/)).toBeVisible();
  await click(p, "1개 업로드");
  await expect(p.getByLabel("업로드 진행률")).toBeHidden({ timeout: 90000 });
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

  const path = info.outputPath("audio.mp4");
  sample(path, "libvpx-vp9", 11, true);
  await select(p, path);
  await p.locator("select").last().selectOption("plain");
  await expect(
    p.getByTitle("서버 인코딩 · H.264/AAC", { exact: true }),
  ).toBeVisible();
  await click(p, "1개 업로드");
  await expect(p.getByLabel("업로드 진행률")).toBeHidden({ timeout: 90000 });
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
  await expect(p.getByTitle(/무음.*H.264.*변환/)).toBeVisible();
  await p.route("**/parts/1", (r) => r.abort());
  const cancelled = p.waitForResponse(
    (r) =>
      r.request().method() === "DELETE" && r.url().includes("/api/uploads/"),
  );
  await click(p, "1개 업로드");
  expect((await cancelled).ok()).toBe(true);
  await expect(p.getByRole("alert")).toContainText("추가 화질 생성 실패");
  const { files } = await library(p);
  expect(files).toHaveLength(1);
  expect(files[0]).toMatchObject({
    playback: null,
    mode: "ENCRYPTED",
    thumbnail: false,
  });
});
