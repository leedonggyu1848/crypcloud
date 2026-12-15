import { expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { keySchema } from "../src/api/schemas.ts";
export async function verifyResumedUpload(
  page: Page,
  pass: string,
  click: (name: string) => Promise<void>,
) {
  await page.click('[title="키 관리"]');
  const keyPassword = page.locator("[role=dialog] input[type=password]");
  const chooser = page.locator("input[type=file]");
  const download = page.waitForEvent("download");
  await keyPassword.fill(pass);
  await click("키 생성");
  const key = {
    name: "test.key",
    mimeType: "application/octet-stream",
    buffer: await readFile(await (await download).path()),
  };
  const raw: unknown = JSON.parse(key.buffer.toString());
  expect(keySchema.parse(raw).format).toBe(2);
  expect(raw).not.toHaveProperty("secret");
  await keyPassword.fill("incorrect");
  await chooser.setInputFiles(key);
  await expect(page.getByRole("alert")).toContainText("비밀번호");
  await keyPassword.fill(pass);
  await chooser.setInputFiles(key);
  await expect(page.locator('[title="키 잠금"]')).toBeVisible();
  await click("업로드");
  const content = Buffer.alloc(4194305, 0x61);
  content.write("original content");
  const picture = await page.screenshot();
  let firstParts = 0;
  page.on("request", (r) => {
    if (r.method() === "PUT" && r.url().endsWith("/parts/0")) firstParts++;
  });
  await page.route("**/parts/1", (r) => r.abort());
  await chooser.setInputFiles({
    name: "secret.txt",
    mimeType: "text/plain",
    buffer: content,
  });
  await click("1개 업로드");
  await expect(page.getByRole("alert")).toBeVisible();
  const resumeHint = process.env.E2E_CAPTURE
    ? "이어서 올릴 수 있습니다"
    : "이어서 전송됩니다";
  await expect(page.getByText(resumeHint)).toBeVisible();
  await page.unroute("**/parts/1");
  await page.reload();
  await page.click('[title="키 관리"]');
  await keyPassword.fill(pass);
  await chooser.setInputFiles(key);
  await expect(page.locator('[title="키 잠금"]')).toBeVisible();
  await click("업로드");
  await chooser.setInputFiles([
    { name: "secret.txt", mimeType: "text/plain", buffer: content },
    { name: "picture.png", mimeType: "image/png", buffer: picture },
  ]);
  await page.locator("select").last().selectOption("plain");
  await click("2개 업로드");
  await page.click('[title="격자 보기"]');
  await expect(page.locator(".tile img")).toHaveCount(1);
  expect(firstParts).toBe(2);
  return { key, keyPassword, chooser, content };
}
