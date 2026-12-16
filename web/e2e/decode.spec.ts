import { test, expect } from "@playwright/test";
import { setup, upload, encodeFixture } from "./renditionFixtures.ts";
import { position, resumed, corruptCopies } from "./renditionRecovery.ts";
test.use({ channel: "chrome" });

for (const paused of [false, true]) {
  test(`undecodable encrypted copies return to the ${paused ? "paused" : "playing"} original`, async ({
    page,
  }, info) => {
    test.setTimeout(120000);
    const { click } = await setup(page, false);
    const path = info.outputPath("decode.mp4");
    encodeFixture(path, 8, true);
    const { copies } = await upload(page, path);
    await page.getByText("decode.mp4", { exact: true }).first().click();
    await click("재생");
    const player = page.locator(".video-player > video");
    const quality = page.getByRole("combobox", { name: "화질" });
    await expect(quality).toHaveValue("original");
    // Wait for initial autoplay before pausing, otherwise pause() can be a no-op.
    await expect
      .poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeGreaterThan(0);
    await position(player, page, paused);
    await corruptCopies(page);
    await quality.selectOption(copies[0]!.id);
    await expect(
      page.getByText("추가 화질 재생 실패 · 원본으로 전환됨"),
    ).toBeVisible({ timeout: 15000 });
    await expect(quality).toHaveValue("original");
    await resumed(player, paused, 720);
    if (!paused) return;
    await click("재생");
    await expect
      .poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime))
      .toBeGreaterThan(1.4);
  });
}

test("an invalid AVC keyframe from WebCodecs is re-encoded before publication", async ({
  page,
}, info) => {
  test.setTimeout(120000);
  const { click } = await setup(page);
  const path = info.outputPath("encode.mp4");
  encodeFixture(path, 3);
  // Supply a length-prefixed IDR that passes the key-packet check but has no picture.
  await page.route(/\/segment\.worker-.*\.js$/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      body:
        `
      self.VideoEncoder = class extends VideoEncoder {
        constructor(init) {
          super({...init,output(chunk,meta){
            if(chunk.type==="key") chunk=new EncodedVideoChunk({
              timestamp:chunk.timestamp, type:"key",duration:chunk.duration,
              data:new Uint8Array([0,0,0,4,0x65,255,255,255])
            });
            init.output(chunk,meta);
          }});
        }
      };
    ` + (await response.text()),
    });
  });
  const ffmpeg = page.waitForRequest(/ffmpeg-core-.*\.wasm$/);
  await Promise.all([ffmpeg, upload(page, path)]);
  await click("encode.mp4");
  await click("재생");
  const player = page.locator(".video-player > video");
  await expect
    .poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeGreaterThan(0.1);
  await expect(page.getByRole("combobox", { name: "화질" })).toHaveValue(
    "auto",
  );
});
