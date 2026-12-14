import { test, expect } from "@playwright/test";
import { prepare } from "./prepare.ts";
test.use({ channel: "chrome" });
test("background upload keeps its destination while browsing and queueing files", async ({
  page,
}) => {
  await prepare(page);
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("새 폴더");
  await page.fill("[name=title]", "work");
  await click("만들기");
  async function add(name: string, plain = false) {
    await click("업로드");
    await page.locator("input[type=file]").setInputFiles({
      name,
      mimeType: "text/plain",
      buffer: Buffer.from(name),
    });
    if (plain) await page.getByLabel(name + " 보호 방식").selectOption("plain");
    await click("1개 업로드");
    await expect(page.getByRole("dialog")).toBeHidden();
  }
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    "**/parts/0",
    async (route) => {
      await gate;
      await route.continue();
    },
    { times: 1 },
  );
  const first = page.waitForRequest("**/parts/0");
  await add("secret.txt");
  await first;
  await click("work");
  await add("discard.txt", true);
  await page.getByLabel("discard.txt 업로드 취소").click();
  await add("second.txt", true);
  await expect(page.getByText(/업로드 대기 · second/)).toBeVisible();
  const search = page.getByPlaceholder("현재 폴더 검색");
  await search.fill("second");
  await click("새 폴더");
  await page.fill("[name=title]", "draft");
  release();
  await expect(page.locator(".upload-status")).toContainText("업로드 완료");
  await expect(page.locator("[name=title]")).toHaveValue("draft");
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "second.txt", exact: true }),
  ).toBeVisible();
  await expect(search).toHaveValue("second");
  await search.clear();
  await expect(page.locator(".filename")).toHaveText("second.txt");
  await click("내 저장소");
  await expect(page.locator(".filename")).toHaveText("secret.txt");
});
