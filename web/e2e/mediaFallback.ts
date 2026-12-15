import { expect, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const digest = (data: Buffer) =>
  createHash("sha256").update(data).digest("hex");

async function original(page: Page, bytes: Buffer, name: string) {
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("alert")).toContainText("다른 플레이어");
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    button(page, "원본 다운로드").click(),
  ]);
  expect(file.suggestedFilename()).toBe(name);
  expect(digest(await readFile(await file.path()))).toEqual(digest(bytes));
  await expect(dialog).toBeHidden();
}

export async function verifyHlsFallback(page: Page, path: string) {
  await page.evaluate(() => {
    Reflect.deleteProperty(window, "showSaveFilePicker");
  });
  await button(page, "video.mp4").click();
  await expect(page.getByText(/메모리 저장은 최대 128 MiB/)).toBeVisible();
  await button(page, "재생").click();
  const quality = page.getByRole("combobox", { name: "화질", exact: true });
  await expect(quality).toHaveValue("original");
  const video = page.locator(".video-player video");
  // The original also uses MediaSource. Fail only the next HLS buffer.
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState))
    .toBeGreaterThanOrEqual(2);
  await page.evaluate(() => {
    const add = Object.getOwnPropertyDescriptor(
      MediaSource.prototype,
      "addSourceBuffer",
    )!;
    MediaSource.prototype.addSourceBuffer = function () {
      Object.defineProperty(MediaSource.prototype, "addSourceBuffer", add);
      throw new DOMException("Unsupported test codec", "NotSupportedError");
    };
  });
  await quality.selectOption("auto");
  await expect(page.getByRole("alert")).toContainText("재생용 사본");
  await original(page, await readFile(path), "video.mp4");
}

export async function verifyNativeFallback(page: Page) {
  await page.keyboard.press("Escape");
  await button(page, "업로드").click();
  const name = "undecodable.mp4";
  const buffer = Buffer.from("Not an MP4");
  await page
    .locator("input[type=file]")
    .setInputFiles({ name, buffer, mimeType: "video/mp4" });
  await expect(
    page.getByRole("switch", { name: /MP4 재생용 사본/ }),
  ).toHaveAccessibleDescription(/원본을 다운로드/);
  await button(page, "1개 업로드").click();
  await button(page, name).click();
  await button(page, "재생").click();
  await original(page, buffer, name);
}
