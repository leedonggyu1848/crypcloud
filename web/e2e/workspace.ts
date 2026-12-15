import type { Page } from "@playwright/test";

export async function accountAction(
  page: Page,
  name: "동영상 설정" | "관리 콘솔" | "로그아웃",
) {
  await page.getByRole("button", { name: "계정 및 설정", exact: true }).click();
  await page.getByRole("button", { name, exact: true }).click();
}

export async function playDash(page: Page) {
  await page.getByText("더보기", { exact: true }).click();
  await page.getByRole("button", { name: "MPEG-DASH", exact: true }).click();
}

export async function manageCopies(page: Page) {
  await page.getByText("더보기", { exact: true }).click();
  await page.getByText("재생 사본 관리", { exact: true }).click();
}
