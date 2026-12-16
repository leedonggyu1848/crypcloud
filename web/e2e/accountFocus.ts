import { expect, type Page } from "@playwright/test";

export async function verifyAccountFocus(page: Page, name: string) {
  const back = page.getByRole("button", { name: "계정 목록" });
  const account = page.getByRole("button", { name, exact: true });
  const overview = page.getByRole("button", { name: "개요" });
  const search = page.getByLabel("아이디 검색");
  await back.click();
  await expect(search).toHaveValue(name);
  await expect(account).toBeFocused();

  await account.press("Enter");
  await expect(back).toBeFocused();
  await overview.press("Enter");
  await expect(search).toHaveValue(name);
  await expect(overview).toBeFocused();

  // A new date range makes the list wait for a fresh response.
  await account.press("Enter");
  await page.getByRole("button", { name: "최근 7일" }).click();
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    "**/api/admin/accounts?*",
    async (route) => {
      await hold;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    await back.press("Enter");
    await expect(page.getByText("계정 불러오는 중…")).toBeVisible();
    await overview.press("Enter");
  } finally {
    release();
  }
  await expect(account).toBeVisible();
  await expect(overview).toBeFocused();
}
