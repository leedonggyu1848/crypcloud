import { expect, type Locator, type Page } from "@playwright/test";
export function holdRead(page: Page, url: string) {
  // Seeking cancels the initial read. Hold its replacement behind the same
  // gate so a real request still reaches the server after deletion.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return new Promise<() => void>((resolve, reject) => {
    page
      .route(url, async (route) => {
        resolve(release);
        await gate;
        await route.continue();
      })
      .catch(reject);
  });
}

export async function position(player: Locator, page: Page, paused: boolean) {
  await player.evaluate((v: HTMLVideoElement) => {
    v.pause();
    v.playbackRate = 0.5;
    v.currentTime = 1.25;
  });
  await expect
    .poll(() =>
      player.evaluate(
        (v: HTMLVideoElement) =>
          !v.seeking && v.readyState >= 2 && v.currentTime >= 1.24,
      ),
    )
    .toBe(true);
  if (!paused) {
    await page
      .locator(".video-player")
      .getByRole("button", { name: "재생", exact: true })
      .click();
    await expect
      .poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeGreaterThan(1.35);
  }
}

export async function resumed(
  player: Locator,
  paused: boolean,
  height: number,
) {
  await expect
    .poll(
      () =>
        player.evaluate((v: HTMLVideoElement) =>
          v.readyState >= 2 && !v.seeking ? v.videoHeight : 0,
        ),
      { timeout: 10000 },
    )
    .toBe(height);
  const time = () => player.evaluate((v: HTMLVideoElement) => v.currentTime);
  const start = await time();
  if (paused) expect(start).toBeCloseTo(1.25, 1);
  else {
    expect(start).toBeGreaterThan(1.3);
    await expect.poll(time).toBeGreaterThan(start + 0.1);
  }
  expect(await player.evaluate((v: HTMLVideoElement) => v.paused)).toBe(paused);
}
