import { expect, test, type Page } from "@playwright/test";
import { prepare } from "./prepare.ts";
import {
  encodeFixture,
  setup,
  upload as uploadRenditions,
} from "./renditionFixtures.ts";
import { z } from "zod";

test.use({ channel: "chrome" });
test.describe.configure({ timeout: 60000 });
const origin = process.env.E2E_ORIGIN!;
const originalDownload = (page: Page) =>
  page.getByRole("button", { name: "원본 다운로드", exact: true });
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
  await expect(originalDownload(page)).toHaveCount(0);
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
  await expect(originalDownload(page)).toBeVisible();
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

test("generated DASH qualities stop on corruption, recover from retirement and stop on source replacement", async ({
  page,
}, info) => {
  test.setTimeout(150000);
  if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin))
    throw Error("Use isolated localhost");
  const { click } = await setup(page);
  const path = info.outputPath("movie.mp4");
  // Mandatory on Chrome builds without a WebCodecs AAC encoder.
  encodeFixture(path, 10, false);
  const { copies, remove, replace } = await uploadRenditions(page, path);
  const low = copies[0]!.id;
  const high = copies[1]!.id;
  const player = page.locator(".video-player > video");
  const quality = page.getByRole("combobox", { name: "화질" });
  const open = async () => {
    await click("movie.mp4");
    await click("MPEG-DASH");
  };
  for (const response of [{ status: 404 }, { body: "bad" }]) {
    await page.route(
      "**/versions/" + low + "/parts/1",
      (r) => r.fulfill(response),
      { times: 1 },
    );
    await open();
    await expect(page.getByText(/재생 사본 검증에 실패/)).toBeVisible();
    await expect(originalDownload(page)).toHaveCount(0);
    await expect(player).toHaveCount(0);
    await page.keyboard.press("Escape");
  }
  // Switch while the first frame is still pending. Metadata alone does not
  // mean playback started or that the browser's paused flag reflects intent.
  const first = "**/versions/" + low + "/parts/1";
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    first,
    async (route) => {
      await gate;
      await route.continue();
    },
    { times: 1 },
  );
  const pending = page.waitForRequest(first);
  await open();
  await pending;
  await expect(page.getByText("DASH", { exact: true })).toBeVisible();
  await expect
    .poll(() => player.evaluate((v: HTMLVideoElement) => v.videoHeight))
    .toBe(360);
  try {
    await quality.selectOption(high);
    await expect
      .poll(() =>
        player.evaluate(
          (v: HTMLVideoElement) =>
            v.videoHeight === 720 && !v.paused && v.currentTime > 0.1,
        ),
      )
      .toBe(true);
  } finally {
    release();
  }
  await quality.selectOption(low);
  await expect
    .poll(() =>
      player.evaluate((v: HTMLVideoElement) =>
        v.readyState >= 2 && !v.seeking ? v.videoHeight : 0,
      ),
    )
    .toBe(360);
  await player.evaluate((v: HTMLVideoElement) => {
    v.pause();
    v.currentTime = 5.25;
  });
  async function pausedAt(height: number) {
    await expect
      .poll(
        () =>
          player.evaluate(
            (v: HTMLVideoElement, h) =>
              v.paused && !v.seeking && v.readyState >= 2 && v.videoHeight === h
                ? v.currentTime
                : -1,
            height,
          ),
        { timeout: 10000 },
      )
      .toBeCloseTo(5.25, 1);
  }
  await pausedAt(360);
  await quality.selectOption(high);
  await pausedAt(720);
  await remove(high);
  await pausedAt(360);
  await expect(quality).toHaveCount(0);
  await replace();
  await expect(page.getByText(/원본 또는 재생 사본이 변경/)).toBeVisible({
    timeout: 9000,
  });
  await expect(originalDownload(page)).toHaveCount(0);
  await expect(player).toHaveCount(0);
});

test("DASH discovery reports listing errors without reading the original", async ({
  page,
}) => {
  const { open, video } = await upload(page);
  let reads = 0;
  page.on("request", (r) => {
    if (/\/api\/versions\/[^/]+$/.test(r.url())) reads++;
  });
  for (const [status, expected] of [
    [403, "세션이 만료"],
    [404, "원본 또는 재생 사본이 변경"],
    [409, "사본 검증에 실패"],
    [503, "네트워크 연결"],
  ] as const) {
    await page.route(
      "**/api/versions/*/playback",
      (r) => r.fulfill({ status }),
      { times: 1 },
    );
    await open();
    await expect(page.getByRole("alert")).toContainText(expected);
    await expect(video).toHaveCount(0);
    await page.keyboard.press("Escape");
  }
  expect(reads).toBe(0);
});

test("native DASH decode failure keeps the paused playhead on another quality, then stops if exhausted", async ({
  page,
}, info) => {
  test.setTimeout(150000);
  if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin))
    throw Error("Use isolated localhost");
  const { click } = await setup(page);
  const path = info.outputPath("decode.mp4");
  encodeFixture(path, 10, false);
  const { copies } = await uploadRenditions(page, path);
  await page.evaluate(() => {
    const create = URL.createObjectURL.bind(URL);
    let media: MediaSource;
    URL.createObjectURL = (object) => {
      if (object instanceof MediaSource) media = object;
      return create(object);
    };
    document.addEventListener("fail-decoder", () => {
      // A short video may already be fully buffered. Reopen MSE before signalling a native error.
      if (media.readyState === "ended") {
        const buffer = media.sourceBuffers[0]!;
        buffer.timestampOffset = 0;
      }
      media.endOfStream("decode");
    });
  });
  await click("decode.mp4");
  await click("MPEG-DASH");
  await expect(page.getByText("DASH", { exact: true })).toBeVisible();
  const player = page.locator(".video-player > video");
  const quality = page.getByRole("combobox", { name: "화질" });
  await expect
    .poll(() => player.evaluate((v: HTMLVideoElement) => v.videoHeight))
    .toBe(360);
  await player.evaluate((v: HTMLVideoElement) => {
    v.pause();
    v.currentTime = 5.25;
  });
  async function pausedAt(height: number) {
    await expect
      .poll(
        () =>
          player.evaluate(
            (v: HTMLVideoElement, h) =>
              v.paused &&
              !v.seeking &&
              v.readyState >= 2 &&
              v.videoHeight === h &&
              v.buffered.length &&
              v.buffered.end(v.buffered.length - 1) > 9.8
                ? v.currentTime
                : -1,
            height,
          ),
        { timeout: 10000 },
      )
      .toBeCloseTo(5.25, 1);
  }
  const fail = () =>
    page.evaluate(() => document.dispatchEvent(new Event("fail-decoder")));
  await pausedAt(360);
  await fail();
  await pausedAt(720);
  await expect(originalDownload(page)).toHaveCount(0);
  await expect(
    quality.locator('option[value="' + copies[0]!.id + '"]'),
  ).toBeDisabled();
  await expect(page.getByText("DASH", { exact: true })).toBeVisible();
  await fail();
  await expect(page.getByText("이 영상의 재생을 중지했습니다.")).toBeVisible();
  await expect(originalDownload(page)).toBeVisible();
  await expect(player).toHaveCount(0);
});
