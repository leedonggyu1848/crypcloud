import { holdRequest } from "./holdRequest.ts";
import { decide } from "./decision.ts";
import { manageCopies } from "./workspace.ts";
import { position, resumed } from "./renditionRecovery.ts";
import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import {
  setup,
  upload,
  verifyTiming,
  encodeFixture,
} from "./renditionFixtures.ts";
import { disposableOrigin } from "./origin.ts";

test.use({ channel: "chrome" });
let origin = "";
test.beforeEach(() => {
  origin = disposableOrigin();
});
for (const audio of [false, true]) {
  test(`switch authenticated ${audio ? "AVC/AAC" : "silent AVC"} qualities at the playhead and stop after replacement`, async ({
    page,
  }, info) => {
    test.setTimeout(150000);
    const { click, decrypt } = await setup(page);
    const path = info.outputPath("movie.mp4");
    encodeFixture(path, 10, audio);
    const { copies, source, replace } = await upload(page, path);
    const ids = copies.map((copy) => copy.id);
    const bytes = audio ? await readFile(path) : undefined;
    for (const copy of copies) {
      const offsets = await verifyTiming(page, source, copy, decrypt, bytes);
      if (audio)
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
    expect(
      await player.evaluate((video: HTMLVideoElement) => video.paused),
    ).toBe(true);
    await click("재생");
    await expect.poll(time).toBeGreaterThan(5.5);
    await quality.selectOption(ids[0]!);
    await expect.poll(height).toBe(360);
    await expect.poll(time).toBeGreaterThan(5.6);
    await expect
      .poll(() => player.evaluate((video: HTMLVideoElement) => video.paused))
      .toBe(false);
    const alternate = "**/versions/" + ids[1] + "/parts/0";
    await page.route(alternate, (r) => r.fulfill({ status: 503 }));
    await quality.selectOption(ids[1]!);
    await expect(
      page.getByText("720p 사용 불가", { exact: true }),
    ).toBeVisible();
    await expect(quality).toHaveValue(ids[0]!);
    expect(await height()).toBe(360);
    await page.unroute(alternate);
    await page.keyboard.press("Escape");
    const broken = "**/versions/" + ids[0] + "/parts/0";
    await page.route(broken, (r) => r.fulfill({ status: 503 }));
    await open();
    await expect.poll(height).toBe(720);
    await expect(
      page.getByText("360p 사용 불가", { exact: true }),
    ).toBeVisible();
    await replace();
    await expect(player).toHaveCount(0, { timeout: 8000 });
    for (const id of ids)
      expect(
        (
          await page.request.get(origin + "/api/versions/" + id + "/parts/1")
        ).status(),
      ).toBe(404);
  });
}
test("a failed first encode leaves the second copy playable and removable", async ({
  page,
}, info) => {
  test.setTimeout(120000);
  const { click } = await setup(page);
  const path = info.outputPath("short.mp4");
  encodeFixture(path, 3);
  const initializations = new Set<string>();
  let failures = 0;
  await page.route("**/api/uploads/*/parts/0", (route) => {
    const url = route.request().url();
    initializations.add(url);
    // Fail every attempt for the first copy, but allow the original and 720p.
    if (url === [...initializations][1]) {
      failures++;
      return route.abort();
    }
    return route.continue();
  });
  const cancel = page.waitForResponse(
    (r) =>
      r.request().method() === "DELETE" && r.url().includes("/api/uploads/"),
  );
  const { copies, source } = await upload(page, path, true);
  expect((await cancel).ok()).toBe(true);
  expect(failures).toBe(3);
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
  await manageCopies(page);
  await click("720p만 삭제");
  await decide(page);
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

test("lost active copy resumes a verified alternate and security failures stop playback", async ({
  page,
}, info) => {
  test.setTimeout(150000);
  const { click } = await setup(page);
  const path = info.outputPath("recover.mp4");
  encodeFixture(path);
  const { copies, source } = await upload(page, path);
  const listing = "**/versions/" + source + "/playback";
  const player = page.locator(".video-player > video");
  const open = async () => {
    await click("recover.mp4");
    await click("재생");
    await expect
      .poll(() => player.evaluate((v: HTMLVideoElement) => v.videoHeight))
      .toBe(360);
  };
  await open();
  await position(player, page, false);
  const init = holdRequest(page, "**/versions/" + copies[1]!.id + "/parts/0");
  await page.route(listing, (route) => route.fulfill({ json: [copies[1]] }));
  const release = await init;
  await expect(page.getByText("추가 화질 확인 중…")).toBeVisible();
  await expect
    .poll(() => player.evaluate((v: HTMLVideoElement) => v.readyState))
    .toBe(0);
  release();
  await resumed(player, false, 720);
  await page.keyboard.press("Escape");
  await page.unroute(listing);
  let alternateRequests = 0;
  page.on("request", (r) => {
    if (r.url().includes("/versions/" + copies[1]!.id)) alternateRequests++;
  });
  await open();
  await page.route(listing, (route) => route.fulfill({ status: 403 }));
  await expect(page.getByRole("alert")).toContainText("스트리밍", {
    timeout: 10000,
  });
  await expect(player).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.unroute(listing);
  for (const result of [{ status: 404 }, { body: "bad" }]) {
    await page.route(
      "**/versions/" + copies[0]!.id + "/parts/0",
      (route) => route.fulfill(result),
      { times: 1 },
    );
    await click("recover.mp4");
    await click("재생");
    await expect(page.getByRole("alert")).toContainText("스트리밍");
    await expect(player).toHaveCount(0);
    await page.keyboard.press("Escape");
  }
  expect(alternateRequests).toBe(0);
});

for (const which of ["alternate", "paused", "playing"]) {
  test(
    "real deleted copy 404 preserves playback: " + which,
    async ({ page }, info) => {
      test.setTimeout(120000);
      const { click } = await setup(page);
      const path = info.outputPath("delete.mp4");
      encodeFixture(path);
      const { copies, source, remove } = await upload(page, path);
      const alternate = which === "alternate";
      const removed = copies[alternate ? 1 : 0]!.id;
      const remaining = copies[alternate ? 0 : 1]!;
      const read =
        origin + "/api/versions/" + removed + (alternate ? "" : "/parts/2");
      // Hold this real request so deletion wins before the visibility timer.
      const pending = holdRequest(page, read);
      await click("delete.mp4");
      await click("재생");
      const player = page.locator(".video-player > video");
      const quality = page.getByRole("combobox", { name: "화질" });
      await expect
        .poll(() => player.evaluate((v: HTMLVideoElement) => v.videoHeight))
        .toBe(360);
      await position(player, page, which === "paused");
      const mediaSource = () =>
        player.evaluate((video: HTMLVideoElement) => video.currentSrc);
      const before = await mediaSource();
      if (alternate) await quality.selectOption(removed);
      const release = await pending;
      await remove(removed);
      const missing = page.waitForResponse(read);
      const renewed = page.waitForResponse(
        origin + "/api/versions/" + source + "/playback",
      );
      release();
      expect((await missing).status()).toBe(404);
      expect(await (await renewed).json()).toEqual([remaining]);
      await expect(quality.locator("option")).toHaveCount(3);
      await resumed(player, which === "paused", remaining.height);
      if (alternate) expect(await mediaSource()).toBe(before);
    },
  );
}
