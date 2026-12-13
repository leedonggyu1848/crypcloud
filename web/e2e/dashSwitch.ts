import { expect, type Page, type Locator } from "@playwright/test";
export async function verifySwitchDuringLoad(
  page: Page,
  player: Locator,
  quality: Locator,
  low: string,
  high: string,
  open: () => Promise<void>,
) {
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
}

export async function useHlsFallback(page: Page) {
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
