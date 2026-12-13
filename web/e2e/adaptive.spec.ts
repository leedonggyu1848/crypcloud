import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { setTimeout as delay } from "node:timers/promises";
import { encodeFixture, setup, upload } from "./renditionFixtures.ts";

test.use({ channel: "chrome" });

test("encrypted silent renditions adapt on verified reads, cancel a switch and stop on corruption", async ({
  page,
}, info) => {
  await verifyAdaptive(page, info, "재생");
});

test("DASH adapts on verified reads, cancels a switch and stops on corruption", async ({
  page,
}, info) => {
  await verifyAdaptive(page, info, "MPEG-DASH");
});

async function verifyAdaptive(
  page: Page,
  info: TestInfo,
  transport: "재생" | "MPEG-DASH",
) {
  test.setTimeout(210000);
  if (
    !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(
      process.env.E2E_ORIGIN ?? "",
    )
  )
    throw Error("Use isolated localhost");
  const { click } = await setup(page);
  const path = info.outputPath("adaptive.mp4");
  encodeFixture(path, 40);
  const { copies } = await upload(page, path);
  const low = copies[0]!.id,
    high = copies[1]!.id;
  const player = page.locator(".video-player > video");
  const quality = page.getByRole("combobox", { name: "화질" });
  const height = () =>
    player.evaluate((v: HTMLVideoElement) =>
      v.readyState >= 2 && !v.seeking ? v.videoHeight : 0,
    );
  const pausedAtSeek = () =>
    player.evaluate(
      (v: HTMLVideoElement) =>
        v.paused &&
        !v.seeking &&
        v.readyState >= 2 &&
        Math.abs(v.currentTime - 5.25) < 0.15,
    );
  const open = async () => {
    await click("adaptive.mp4");
    await click(transport);
  };

  // Fetch real ciphertext from the packaged server before delaying delivery.
  const media = "**/versions/" + low + "/parts/*";
  const reads = new Set<string>();
  await page.route(media, async (route) => {
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    if (!route.request().url().endsWith("/0")) {
      reads.add(route.request().url());
      await delay(250);
    }
    await route.fulfill({ response });
  });
  await open();
  await expect(quality).toHaveValue("auto");
  if (transport === "MPEG-DASH")
    await expect(page.getByText("DASH", { exact: true })).toBeVisible();
  await expect.poll(height, { timeout: 15000 }).toBe(360);
  await expect.poll(height, { timeout: 45000 }).toBe(720);
  expect(reads.size).toBeGreaterThanOrEqual(3);
  await expect(quality).toHaveValue("auto");
  await expect(page.getByText("현재 720p", { exact: true })).toBeVisible();
  await page.unroute(media);

  await player.evaluate((v: HTMLVideoElement) => v.pause());
  await quality.selectOption(low);
  await expect.poll(height, { timeout: 15000 }).toBe(360);
  await player.evaluate((v: HTMLVideoElement) => {
    v.currentTime = 5.25;
  });
  await expect.poll(pausedAtSeek).toBe(true);

  await cancelQualitySwitch(page, low, high);
  expect(await height()).toBe(360);
  await quality.selectOption(high);
  await expect.poll(height, { timeout: 15000 }).toBe(720);
  await expect.poll(pausedAtSeek).toBe(true);
  await page.keyboard.press("Escape");
  await expect(player).toHaveCount(0);

  await verifyCorruptPart(page, low, high, open, transport);
}
async function cancelQualitySwitch(page: Page, low: string, high: string) {
  const quality = page.getByRole("combobox", { name: "화질" });
  const init = "**/versions/" + high + "/parts/0";
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const arrival = page.waitForRequest(init);
  await page.route(
    init,
    async (route) => {
      const response = await route.fetch();
      await gate;
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  await quality.selectOption(high);
  const request = await arrival;
  const cancelled = page.waitForEvent("requestfailed", (r) => r === request);
  await quality.selectOption(low);
  release();
  await cancelled;
  await expect(quality).toHaveValue(low);
}
async function verifyCorruptPart(
  page: Page,
  low: string,
  high: string,
  open: () => Promise<void>,
  transport: "재생" | "MPEG-DASH",
) {
  const player = page.locator(".video-player > video");
  let alternateRequests = 0;
  page.on("request", (r) => {
    if (r.url().includes("/versions/" + high)) alternateRequests++;
  });
  await page.route("**/versions/" + low + "/parts/1", async (route) => {
    const response = await route.fetch();
    const body = await response.body();
    body[0] = body[0]! ^ 1;
    await route.fulfill({ response, body });
  });
  await open();
  await expect(page.getByRole("alert")).toContainText(
    transport === "MPEG-DASH" ? "재생 사본 검증에 실패" : "스트리밍",
    {
      timeout: 15000,
    },
  );
  await expect(player).toHaveCount(0);
  expect(alternateRequests).toBe(0);
}
