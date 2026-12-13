import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import {
  setup,
  upload,
  verifyTiming,
  encodeFixture,
} from "./renditionFixtures.ts";

test.use({ channel: "chrome" });
const origin = process.env.E2E_ORIGIN!;
test.beforeEach(async ({ page }) => {
  test.skip(!process.env.E2E_VIDEO, "Needs local ffmpeg");
  if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin))
    throw Error("Use isolated localhost");
  await page.goto(origin);
  test.skip(
    !(await page.evaluate(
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
    )),
    "AAC encoder unavailable",
  );
});
test("switch authenticated qualities at the playhead and stop after replacement", async ({
  page,
}, info) => {
  test.setTimeout(150000);
  const { click, decrypt } = await setup(page);
  const path = info.outputPath("movie.mp4");
  encodeFixture(path);
  const { copies, source, replace } = await upload(page, path);
  const ids = copies.map((copy) => copy.id);
  for (const copy of copies) {
    const offsets = await verifyTiming(page, source, copy, decrypt);
    await info.attach(copy.height + "p audio offsets in seconds", {
      body: JSON.stringify(offsets),
      contentType: "application/json",
    });
  }
  const open = async () => {
    await page.getByText("movie.mp4", { exact: true }).first().click();
    await click("재생");
  };
  await open();
  const quality = page.getByRole("combobox", { name: "화질" });
  const player = page.locator(".video-player > video");
  const height = () =>
    player.evaluate((video: HTMLVideoElement) => video.videoHeight);
  const time = () =>
    player.evaluate((video: HTMLVideoElement) => video.currentTime);
  await expect.poll(height).toBe(360);
  await player.evaluate((video: HTMLVideoElement) => {
    video.pause();
    video.currentTime = 5.25;
  });
  await expect.poll(time).toBeCloseTo(5.25, 1);
  await quality.selectOption(ids[1]!);
  await expect.poll(height).toBe(720);
  await expect.poll(time).toBeCloseTo(5.25, 1);
  expect(await player.evaluate((video: HTMLVideoElement) => video.paused)).toBe(
    true,
  );
  await click("재생");
  await expect.poll(time).toBeGreaterThan(5.5);
  await quality.selectOption(ids[0]!);
  await expect.poll(height).toBe(360);
  await expect.poll(time).toBeGreaterThan(5.6);
  expect(await player.evaluate((video: HTMLVideoElement) => video.paused)).toBe(
    false,
  );
  const alternate = "**/versions/" + ids[1] + "/parts/0";
  await page.route(alternate, (r) => r.fulfill({ body: "bad" }));
  await quality.selectOption(ids[1]!);
  await expect(page.getByText("720p 사용 불가", { exact: true })).toBeVisible();
  await expect(quality).toHaveValue(ids[0]!);
  expect(await height()).toBe(360);
  await page.unroute(alternate);
  await page.keyboard.press("Escape");
  const broken = "**/versions/" + ids[0] + "/parts/0";
  await page.route(broken, (r) => r.fulfill({ body: "bad" }));
  await open();
  await expect.poll(height).toBe(720);
  await expect(page.getByText("360p 사용 불가", { exact: true })).toBeVisible();
  await replace();
  await expect(player).toHaveCount(0, { timeout: 8000 });
  for (const id of ids)
    expect(
      (
        await page.request.get(origin + "/api/versions/" + id + "/parts/1")
      ).status(),
    ).toBe(404);
});

test("a failed first encode leaves the second copy playable and removable", async ({
  page,
}, info) => {
  test.setTimeout(120000);
  const { click } = await setup(page);
  const path = info.outputPath("short.mp4");
  encodeFixture(path, 3);
  let initializations = 0;
  await page.route("**/api/uploads/*/parts/0", (route) =>
    ++initializations === 2 ? route.abort() : route.continue(),
  );
  const cancel = page.waitForResponse(
    (r) =>
      r.request().method() === "DELETE" && r.url().includes("/api/uploads/"),
  );
  const { copies, source } = await upload(page, path, true);
  expect((await cancel).ok()).toBe(true);
  await click("short.mp4");
  await click("재생");
  await expect
    .poll(() =>
      page
        .locator(".video-player > video")
        .evaluate((video: HTMLVideoElement) => video.videoHeight),
    )
    .toBe(720);
  await page.keyboard.press("Escape");
  await click("short.mp4");
  await page.getByText("더보기", { exact: true }).click();
  page.once("dialog", (d) => d.accept());
  await click("720p 재생 사본만 삭제");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(
    (
      await page.request.get(
        origin + "/api/versions/" + copies[0]!.id + "/parts/0",
      )
    ).status(),
  ).toBe(404);
  expect(
    await (
      await page.request.get(origin + "/api/versions/" + source + "/playback")
    ).json(),
  ).toEqual([]);
  await page.evaluate(() =>
    Reflect.deleteProperty(window, "showSaveFilePicker"),
  );
  await click("short.mp4");
  const download = page.waitForEvent("download");
  await click("다운로드");
  expect(await readFile(await (await download).path())).toEqual(
    await readFile(path),
  );
});
