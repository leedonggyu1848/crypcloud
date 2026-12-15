import { accountAction } from "./workspace.ts";
import { expect, test } from "@playwright/test";
import { prepare } from "./prepare.ts";
import { sample } from "./transcodeFixtures.ts";

test.use({ channel: "chrome" });
test.skip(
  process.env.WEB_DIAGNOSTICS !== "true",
  "Requires the opt-in telemetry endpoint",
);

for (const scenario of [
  {
    first: "AVC_UNSUPPORTED",
    site: "FFMPEG_RECOVERED",
    inject:
      "VideoEncoder.isConfigSupported = async () => ({ supported: false });",
  },
  {
    first: "CONVERSION_RUN",
    site: "FFMPEG_LOAD",
    inject:
      'VideoEncoder.prototype.encode = () => { throw Error("private failure"); };',
  },
]) {
  test(
    "encrypted video diagnostics " + scenario.first,
    async ({ page }, info) => {
      test.setTimeout(90000);
      await prepare(page);
      await accountAction(page, "동영상 설정");
      await page.getByRole("checkbox", { name: /오류 진단/ }).check();
      await page.keyboard.press("Escape");
      await page.route(/\/segment\.worker-.*\.js$/, async (route) => {
        const response = await route.fetch();
        await route.fulfill({
          response,
          body: scenario.inject + "\n" + (await response.text()),
        });
      });
      if (scenario.site === "FFMPEG_LOAD")
        await page.route(/\/ffmpeg-.*\.js$/, (route) => route.abort());
      const path = info.outputPath("private.webm");
      sample(path, "libvpx-vp9", 2);
      await page.getByRole("button", { name: "업로드", exact: true }).click();
      await page.locator("input[type=file]").setInputFiles(path);
      await page.getByRole("switch", { name: /MP4 재생용 사본/ }).check();
      const response = page.waitForResponse("**/api/telemetry");
      await page.getByRole("button", { name: "1개 업로드" }).click();
      const event = await response;
      expect(event.status()).toBe(202);
      const headers = await event.request().allHeaders();
      expect(headers).not.toHaveProperty("x-account");
      expect(headers).not.toHaveProperty("referer");
      expect(headers["x-csrf-token"]).toBeTruthy();
      expect(event.request().postDataJSON()).toEqual({
        v: 2,
        first: scenario.first,
        site: scenario.site,
      });
    },
  );
}
