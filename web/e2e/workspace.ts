import type { Page } from "@playwright/test";

export function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

export function click(page: Page, name: string) {
  return button(page, name).click();
}

export async function uploadAndPreview(
  page: Page,
  name: string,
  mimeType: string,
  content: string | Buffer,
  plain = false,
) {
  await click(page, "업로드");
  await page.locator("input[type=file]").setInputFiles({
    name,
    mimeType,
    buffer: typeof content === "string" ? Buffer.from(content) : content,
  });
  if (plain) await page.getByLabel(name + " 암호화 여부").selectOption("plain");
  await click(page, "1개 업로드");
  await click(page, name);
  await click(page, "미리보기");
}

export function uploadResult(page: Page, failed = false) {
  return page.getByRole(failed ? "alert" : "status", { name: "업로드 결과" });
}

export async function accountAction(
  page: Page,
  name: "동영상 설정" | "관리 콘솔" | "로그아웃",
) {
  await click(page, "계정 및 설정");
  await click(page, name);
}

export async function playDash(page: Page) {
  await page.getByText("더보기", { exact: true }).click();
  await click(page, "MPEG-DASH");
}

export async function manageCopies(page: Page) {
  await page.getByText("더보기", { exact: true }).click();
  await page.getByText("추가 화질 관리", { exact: true }).click();
}
