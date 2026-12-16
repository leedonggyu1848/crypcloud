import { accountAction } from "./workspace.ts";
import { expect, type Page } from "@playwright/test";
export async function verifyMemberLogout(page: Page, origin: string) {
  const tab = await page.context().newPage();
  await tab.goto(origin + "/#admin");
  await expect(tab.getByText(/관리 권한이 없습니다/)).toBeVisible();
  expect((await tab.request.get(origin + "/api/admin/accounts")).status()).toBe(
    403,
  );
  const checkpoint = await page.evaluate(async () => {
    const session = await fetch("/api/session");
    const account: unknown = await session.json();
    if (
      !account ||
      typeof account !== "object" ||
      !("accountId" in account) ||
      typeof account.accountId !== "string"
    )
      throw Error("Missing account");
    const key = "crypcloud:pending:v3:" + account.accountId + ":vault:test";
    localStorage.setItem(key, "test");
    localStorage.setItem("crypcloud:pending:v3:other:vault:test", "keep");
    return key;
  });
  await accountAction(page, "로그아웃");
  await expect(tab.locator("[name=password]")).toBeVisible();
  expect(
    await tab.evaluate(
      (key) => [
        localStorage.getItem(key),
        localStorage.getItem("crypcloud:pending:v3:other:vault:test"),
      ],
      checkpoint,
    ),
  ).toEqual([null, "keep"]);
  await tab.close();
}
