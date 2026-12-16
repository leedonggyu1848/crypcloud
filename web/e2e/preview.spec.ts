import { uploadAndPreview } from "./workspace.ts";
import { holdRequest } from "./holdRequest.ts";
import { test, expect } from "@playwright/test";
import { prepare } from "./prepare.ts";
import { snapshotSchema } from "../src/api/schemas.ts";

test.use({ channel: "chrome" });
test("encrypted text restores directly and keeps file actions on failure", async ({
  page,
}) => {
  await prepare(page);
  let lookups = 0;
  await page.route("**/versions/*/playback", (route) => {
    lookups++;
    return route.abort();
  });
  await uploadAndPreview(page, "note.txt", "text/plain", "private text");
  await expect(page.locator("pre")).toContainText("private text");
  await page.goBack();
  await expect(page.getByRole("dialog")).toBeHidden();
  const pending = holdRequest(page, "**/parts/0");
  await page.goForward();
  const release = await pending;
  try {
    await expect(page.getByRole("dialog")).toHaveAccessibleName(/미리보기/);
    await expect(page.locator(".file-summary")).toHaveCount(0);
  } finally {
    release();
  }
  await expect(page.locator("pre")).toContainText("private text");
  await page.goBack();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeHidden();
  await page.route("**/parts/0", (route) => route.fulfill({ status: 404 }), {
    times: 1,
  });
  await page.goForward();
  await expect(dialog.getByRole("alert")).toContainText(
    "항목을 찾을 수 없습니다",
  );
  await expect(dialog).toHaveAccessibleName("파일 정보");
  await expect(dialog.getByTitle("다운로드")).toBeEnabled();
  await dialog.getByRole("button", { name: "미리보기" }).click();
  await expect(page.locator("pre")).toContainText("private text");
  expect(lookups).toBe(0);
});

test("discovery outage uses only an independently verified original", async ({
  page,
}) => {
  test.skip(!process.env.E2E_VIDEO, "Requires the local video fixture");
  test.setTimeout(60000);
  await prepare(page);
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("업로드");
  await page.locator("input[type=file]").setInputFiles(process.env.E2E_VIDEO!);
  await page.getByRole("switch").check();
  await click("1개 업로드");
  await expect(page.getByLabel("업로드 진행률")).toBeHidden({ timeout: 90000 });
  const item = snapshotSchema.parse(
    await (
      await page.request.get(process.env.E2E_ORIGIN + "/api/library")
    ).json(),
  ).files[0]!;
  expect(item.playback).toBeTruthy();
  const path = "/api/versions/" + item.version;
  let originalReads = 0;
  page.on("request", (request) => {
    if (request.url().endsWith(path)) originalReads++;
  });
  const open = async () => {
    await click("video.mp4");
    await click("재생");
  };
  const player = page.locator(".video-player > video");
  const listing = "**" + path + "/playback";
  for (const status of [403, 404, 409, 200]) {
    await page.route(
      listing,
      (route) => route.fulfill({ status, json: { invalid: true } }),
      { times: 1 },
    );
    await open();
    await expect(page.getByRole("alert")).toContainText("추가 화질");
    await expect(player).toHaveCount(0);
    await page.keyboard.press("Escape");
  }
  expect(originalReads).toBe(0);
  await page.route(listing, (route) => route.fulfill({ status: 503 }));
  // A native Blob fallback can also decode this small fixture. Check which
  // source actually reached the player.
  await page.evaluate(() => {
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (source) => {
      const url = create(source);
      if (source instanceof MediaSource)
        document.documentElement.dataset.mediaSource = url;
      return url;
    };
  });
  await open();
  await expect
    .poll(() => player.evaluate((v: HTMLVideoElement) => v.videoHeight))
    .toBe(180);
  expect(
    await player.evaluate(
      (video: HTMLVideoElement) =>
        video.src === document.documentElement.dataset.mediaSource,
    ),
  ).toBe(true);
  expect(originalReads).toBe(1);
  await page.keyboard.press("Escape");
  await page.route("**" + path + "/parts/0", (route) =>
    route.fulfill({ body: "damaged" }),
  );
  await open();
  await expect(page.getByRole("alert")).toContainText("조각 검증 실패");
  expect(originalReads).toBe(2);
  await expect(player).toHaveCount(0);
});
