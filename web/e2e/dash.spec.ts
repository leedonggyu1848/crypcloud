import { expect, test, type Page } from "@playwright/test";
import { prepare } from "./prepare.ts";
import { z } from "zod";

test.use({ channel: "chrome" });
test.describe.configure({ timeout: 60000 });
const origin = process.env.E2E_ORIGIN!;
async function upload(page: Page) {
  test.skip(!process.env.E2E_VIDEO, "Needs a local 12s MP4");
  await prepare(page);
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("업로드");
  await page.locator("input[type=file]").setInputFiles(process.env.E2E_VIDEO!);
  await page.getByRole("switch").check();
  await click("1개 업로드");
  await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 20000 });
  async function open() {
    await page.getByText("video.mp4", { exact: true }).first().click();
    await click("MPEG-DASH");
  }
  return { open, video: page.locator(".video-player > video") };
}

test("legacy DASH seeks and stops when its session expires", async ({
  page,
}) => {
  const { open, video } = await upload(page);
  await open();
  await expect(page.getByText("DASH", { exact: true })).toBeVisible();
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeGreaterThan(0.1);
  for (const t of [9.1, 1.3, 4, 7.95]) {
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
  const { csrf } = z
    .object({ csrf: z.string() })
    .parse(await (await page.request.get(origin + "/api/session")).json());
  const logout = await page.request.post(origin + "/api/logout", {
    headers: { "X-CSRF-TOKEN": csrf },
  });
  expect(logout.ok()).toBe(true);
  await expect(page.getByText(/세션이 만료되었습니다/)).toBeVisible({
    timeout: 9000,
  });
  await expect(video).toHaveCount(0);
});

async function useHlsFallback(page: Page) {
  await page.evaluate(() => {
    const support = MediaSource.isTypeSupported.bind(MediaSource);
    MediaSource.isTypeSupported = (type) => {
      if (type.startsWith('video/mp4; codecs="avc1.')) {
        MediaSource.isTypeSupported = support;
        return false;
      }
      return support(type);
    };
  });
}

test("report HLS fallback and guide download when neither transport is supported", async ({
  page,
}) => {
  const { open, video } = await upload(page);
  await useHlsFallback(page);
  await open();
  await expect(page.getByText("DASH 미지원 · HLS 재생")).toBeVisible();
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeGreaterThan(0.1);
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    MediaSource.isTypeSupported = () => false;
  });
  await open();
  await expect(
    page.getByText(/DASH와 HLS 재생을 지원하지 않습니다/),
  ).toBeVisible();
  await expect(video).toHaveCount(0);
});

test("retry transient DASH reads without switching transport", async ({
  page,
}) => {
  const { open, video } = await upload(page);
  let requests = 0;
  await page.route("**/versions/*/parts/1", (route) => {
    requests++;
    return requests === 1 ? route.fulfill({ status: 503 }) : route.continue();
  });
  await open();
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeGreaterThan(0.1);
  await expect(page.getByText("DASH", { exact: true })).toBeVisible();
  expect(requests).toBe(2);
});

test("HLS fallback preserves authorization and stale-source failures", async ({
  page,
}) => {
  const { open, video } = await upload(page);
  const fragment = "**/versions/*/parts/1";
  await useHlsFallback(page);
  await page.route(fragment, (r) => r.fulfill({ status: 403 }));
  await open();
  await expect(page.getByText(/세션이 만료되었습니다/)).toBeVisible();
  await expect(video).toHaveCount(0);
  await page.unroute(fragment);
  await page.keyboard.press("Escape");
  await useHlsFallback(page);
  await open();
  await expect(page.getByText("DASH 미지원 · HLS 재생")).toBeVisible();
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeGreaterThan(0.1);
  await page.route("**/api/versions/*/playback", (r) =>
    r.fulfill({ status: 404 }),
  );
  await expect(page.getByText(/원본 또는 재생 사본이 변경/)).toBeVisible({
    timeout: 9000,
  });
  await expect(video).toHaveCount(0);
});
