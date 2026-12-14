import {
  test,
  expect,
  type Page,
  type Locator,
  type TestInfo,
} from "@playwright/test";
import { execFileSync } from "node:child_process";
import { stat } from "node:fs/promises";
import { setup, encodeFixture } from "./renditionFixtures.ts";

test.use({ channel: "chrome" });
async function generateSelected(page: Page) {
  await page.getByRole("button", { name: "선택한 1개 화질 생성" }).click();
  await page.getByTitle("닫기", { exact: true }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.locator(".copy-job")).toContainText("완료", {
    timeout: 45000,
  });
}
test("large originals stream without copies and encrypted copies can be added later", async ({
  page,
}, info) => {
  test.setTimeout(150000);
  if (
    !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(
      process.env.E2E_ORIGIN ?? "",
    )
  )
    throw Error("Use disposable localhost");
  const { click } = await setup(page, false);
  const clip = info.outputPath("clip.mp4");
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=1280x720:rate=30",
    "-t",
    "8",
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-g",
    "30",
    "-bf",
    "0",
    clip,
  ]);
  const video = page.locator(".video-player video");
  const ready = () =>
    expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState))
      .toBeGreaterThan(1);
  await verifyReads(page, info, clip, click, video, ready);
  await click("secure.mp4");
  await page.getByText("더보기", { exact: true }).click();
  await click("사본 추가 생성");
  await page.getByRole("checkbox", { name: /기본 MP4/ }).check();
  await generateSelected(page);
  await click("secure.mp4");
  await click("재생");
  await ready();
  const select = page.getByRole("combobox", { name: "화질" });
  await expect(select).toHaveValue("original");
  await video.evaluate((v: HTMLVideoElement) => {
    v.pause();
    v.currentTime = 23;
    v.volume = 0.3;
    v.playbackRate = 1.25;
  });
  await ready();
  await switchSources(page, select, video, ready);
});
async function switchSources(
  page: Page,
  select: Locator,
  video: Locator,
  ready: () => Promise<void>,
) {
  for (const value of ["auto", "original"]) {
    // Exercise the native range fallback when returning from a copy.
    if (value === "original")
      await page.evaluate(() => {
        MediaSource.isTypeSupported = () => false;
      });
    await select.selectOption(value);
    await expect
      .poll(() =>
        video.evaluate((v: HTMLVideoElement) =>
          v.src.includes("/__original/")
            ? "original"
            : v.src.startsWith("blob:")
              ? "auto"
              : "",
        ),
      )
      .toBe(value);
    await ready();
    await expect
      .poll(() =>
        video.evaluate((v: HTMLVideoElement) => [
          Math.round(v.currentTime),
          v.paused,
          v.volume,
          v.playbackRate,
        ]),
      )
      .toEqual([23, true, 0.3, 1.25]);
  }
}
async function verifyReads(
  page: Page,
  info: TestInfo,
  clip: string,
  click: (name: string) => Promise<void>,
  video: Locator,
  ready: () => Promise<void>,
) {
  for (const name of ["plain.mp4", "secure.mp4"]) {
    const path = info.outputPath(name);
    execFileSync("ffmpeg", [
      "-loglevel",
      "error",
      "-stream_loop",
      "20",
      "-i",
      clip,
      "-c",
      "copy",
      path,
    ]);
    expect((await stat(path)).size).toBeGreaterThan(128 * 1024 * 1024);
    await click("업로드");
    await page.locator("input[type=file]").setInputFiles(path);
    if (name === "plain.mp4")
      await page.getByLabel(name + " 보호 방식").selectOption("plain");
    await expect(page.getByRole("switch")).not.toBeChecked();
    await click("1개 업로드");
    await page
      .getByText(name, { exact: true })
      .first()
      .click({ timeout: 45000 });
    const parts = new Set<string>();
    page.on("request", (r) => {
      if (r.method() === "GET" && r.url().includes("/parts/"))
        parts.add(r.url());
    });
    await click("재생");
    await ready();
    expect(parts.size).toBeLessThan(30);
    for (const time of [141, 5]) {
      await video.evaluate((v: HTMLVideoElement, t) => {
        v.pause();
        v.currentTime = t;
      }, time);
      await expect
        .poll(() =>
          video.evaluate(
            (v: HTMLVideoElement) => !v.seeking && v.readyState >= 2,
          ),
        )
        .toBe(true);
      expect(
        await video.evaluate((v: HTMLVideoElement) => v.currentTime),
      ).toBeCloseTo(time, 0);
    }
    await page.keyboard.press("Escape");
  }
}

test("upload preferences, per-file overrides, later transcode and bulk removal", async ({
  page,
}, info) => {
  test.setTimeout(120000);
  if (
    !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(
      process.env.E2E_ORIGIN ?? "",
    )
  )
    throw Error("Use disposable localhost");
  const { click } = await setup(page, false);
  await click("동영상 설정");
  await page.getByLabel("업로드 시 MP4 사본 자동 생성").check();
  await page.getByLabel("기본 재생 화질").selectOption("360");
  await page.keyboard.press("Escape");
  const paths = ["one.mp4", "two.mp4"].map((name) => info.outputPath(name));
  for (const path of paths) encodeFixture(path, 4, true);
  await click("업로드");
  await page.locator("input[type=file]").setInputFiles(paths);
  await expect(page.getByRole("switch")).toBeChecked();
  await page.getByLabel("이 영상 사본 생성").last().uncheck();
  await click("2개 업로드");
  const closed = () =>
    expect(page.getByRole("dialog")).toBeHidden({ timeout: 45000 });
  await expect(page.getByLabel("업로드 진행률")).toBeHidden({ timeout: 45000 });
  await click("two.mp4");
  await click("재생");
  await expect(page.getByText("원본", { exact: true })).toBeVisible();
  await expect(page.getByLabel("화질", { exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await click("one.mp4");
  await page.getByText("더보기", { exact: true }).click();
  await click("사본 추가 생성");
  await page.getByRole("checkbox", { name: /360p/ }).check();
  await generateSelected(page);
  await click("one.mp4");
  await click("재생");
  await expect(page.getByText("현재 360p")).toBeVisible();
  await expect
    .poll(() =>
      page.locator("video").evaluate((v: HTMLVideoElement) => v.videoHeight),
    )
    .toBe(360);
  await page.keyboard.press("Escape");
  await click("one.mp4");
  await page.getByText("더보기", { exact: true }).click();
  page.once("dialog", (d) => d.accept());
  await click("모든 사본 삭제");
  await closed();
  await click("one.mp4");
  await click("재생");
  await expect
    .poll(() =>
      page.locator("video").evaluate((v: HTMLVideoElement) => v.videoHeight),
    )
    .toBe(720);
  await expect(page.getByLabel("화질", { exact: true })).toHaveCount(0);
});

test("encrypted AAC copy controls fit a narrow dialog and stay usable after upload", async ({
  page,
}, info) => {
  if (
    !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(
      process.env.E2E_ORIGIN ?? "",
    )
  )
    throw Error("Use disposable localhost");
  test.setTimeout(90000);
  const { click } = await setup(page, false);
  await page.setViewportSize({ width: 375, height: 812 });
  const path = info.outputPath("audio.mp4");
  encodeFixture(path, 4, true);
  await click("업로드");
  await page.locator("input[type=file]").setInputFiles(path);
  await page.getByRole("switch").check();
  const choice = page.getByRole("checkbox", { name: /360p · 예상/ });
  await expect(choice).toBeEnabled({ timeout: 20000 });
  const fits = () =>
    page.getByRole("dialog").evaluate((el) => el.scrollWidth <= el.clientWidth);
  expect(await fits()).toBe(true);
  expect(
    await choice.evaluate((el) => el.getBoundingClientRect().width),
  ).toBeLessThan(32);
  await page.getByText("최대 360p", { exact: true }).click();
  await expect(choice).toBeChecked();
  await click("1개 업로드");
  await expect(page.getByRole("alert")).toContainText("360p 완료", {
    timeout: 45000,
  });
  await click("audio.mp4");
  await page.getByText("더보기", { exact: true }).click();
  await click("사본 추가 생성");
  const create = page.getByRole("checkbox", { name: /720p/ });
  await expect(create).toBeEnabled({ timeout: 20000 });
  expect(await fits()).toBe(true);
  await create.check();
  await generateSelected(page);
  await page.getByTitle("키 잠금").click();
  await expect(page.locator(".copy-job")).toHaveCount(0);
});
