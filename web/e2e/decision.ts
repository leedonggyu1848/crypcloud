import { type Page } from "@playwright/test";

export async function decide(page: Page, accept = true) {
  const dialog = page.getByRole("alertdialog");
  const message = await dialog.locator("p").textContent();
  await dialog.getByRole("button", { name: accept ? "확인" : "취소" }).click();
  return message;
}
