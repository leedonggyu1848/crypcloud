import { expect, type Page } from "@playwright/test";
export async function verifyHistory(
  page: Page,
  click: (name: string) => Promise<void>,
) {
  await page.keyboard.press("Escape");
  await click("secret.txt");
  await page.getByText("더보기", { exact: true }).click();
  await click("원본 교체");
  await page.locator("input[type=file]").setInputFiles({
    name: "changed.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("new plain content"),
  });
  await page.locator(".upload-row select").selectOption("plain");
  page.once("dialog", (d) => d.accept());
  await click("교체");
  for (const [name, next, content] of [
    ["changed.txt", "secret.txt", "original content"],
    ["secret.txt", "changed.txt", "new plain content"],
  ] as const) {
    await click(name);
    await page.getByText("이전 버전", { exact: true }).click();
    page.once("dialog", (d) => d.accept());
    await click("버전 복원");
    await click(next);
    await click("미리보기");
    await expect(page.locator("pre")).toContainText(content);
    await page.keyboard.press("Escape");
  }
}
