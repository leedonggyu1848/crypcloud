import { holdRequest } from "./holdRequest.ts";
import { accountAction } from "./workspace.ts";
import { expectUnloadWarning } from "./unload.ts";
import { expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { keySchema } from "../src/api/schemas.ts";
export async function openUnlockDialog(page: Page) {
  await page
    .getByTitle(process.env.E2E_CAPTURE ? "키 관리" : "키 잠금 해제")
    .click();
}
export async function verifyResumedUpload(
  page: Page,
  pass: string,
  click: (name: string) => Promise<void>,
) {
  await page.click(
    process.env.E2E_CAPTURE ? '[title="키 관리"]' : '[title="키 설정"]',
  );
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
  await openUnlockDialog(page);
  await keyPassword.fill(pass);
  await chooser.setInputFiles(key);
  await expect(page.locator('[title="키 잠금"]')).toBeVisible();
  await click("업로드");
  await chooser.setInputFiles([
    { name: "secret.txt", mimeType: "text/plain", buffer: content },
    { name: "picture.png", mimeType: "image/png", buffer: picture },
  ]);
  await page.locator("select").last().selectOption("plain");
  if (process.env.E2E_CAPTURE) await click("2개 업로드");
  else await verifyConsoleUpload(page, click);
  await page.click('[title="격자 보기"]');
  await expect(page.locator(".tile img")).toHaveCount(1);
  expect(firstParts).toBe(2);
  return { key, keyPassword, chooser, content };
}

// Use the admin's existing upload so other tests never leave files in this vault.
async function verifyConsoleUpload(
  page: Page,
  click: (name: string) => Promise<void>,
) {
  const held = holdRequest(page, "**/uploads/*/parts/0");
  await click("2개 업로드");
  const resume = await held;
  try {
    await accountAction(page, "관리 콘솔");
    await expect(page.locator(".console")).toBeVisible();
    expect(page.context().pages()).toHaveLength(1);
    await expectUnloadWarning(page, true);
    await click("내 저장소");
    await expect(page.getByLabel("업로드 진행률")).toBeVisible();
    await page.goForward();
    await expect(page.locator(".console")).toBeVisible();
  } finally {
    resume();
  }
  await expect(
    page.locator('progress[aria-label="업로드 진행률"]'),
  ).toHaveCount(0);
  await expectUnloadWarning(page, false);
  await page.goBack();
  await expect(
    page.getByRole("button", { name: "secret.txt", exact: true }),
  ).toBeVisible();
}
