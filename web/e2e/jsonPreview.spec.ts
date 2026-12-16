import { test, expect, type Page } from "@playwright/test";
import { prepare } from "./prepare.ts";

test.use({ channel: "chrome" });

async function preview(page: Page, name: string, text: string) {
  await prepare(page);
  const click = (label: string) =>
    page.getByRole("button", { name: label, exact: true }).click();
  await click("업로드");
  await page.locator("input[type=file]").setInputFiles({
    name,
    mimeType: "application/json",
    buffer: Buffer.from(text),
  });
  await click("1개 업로드");
  await click(name);
  await click("미리보기");
  return click;
}

test("JSON tree preserves literals, exposes duplicate keys and copies paths and values", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const click = await preview(
    page,
    "items.json",
    '{"items":[{"id":9007199254740993,"id":1.0}],"html":"<img src=x onerror=alert(1)>"}',
  );
  const tree = page.locator(".json-tree");
  await expect(tree).toContainText("중복 키");
  await expect(
    page.locator(".json-tools").first().getByRole("button"),
  ).toHaveCount(1);
  await expect(tree).toContainText("<img src=x");
  await expect(tree.locator("img")).toHaveCount(0);
  await tree.getByText("9007199254740993").click();
  await click("경로 복사");
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe("$.items[0].id");
  await click("값 복사");
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe("9007199254740993");
  const depth = page.getByLabel("펼칠 깊이");
  await depth.selectOption({ label: "모두 접기" });
  await expect(tree).toContainText("{…} 2개");
  await depth.selectOption("1");
  await expect(tree).toContainText("[…] 1개");
  await depth.selectOption({ label: "모두 펼치기" });
  await expect(tree).toContainText("1.0");
  await click("원문 보기");
  await expect(page.locator(".json-preview")).toContainText("9007199254740993");
  await click("정렬 보기");
  await expect(tree).toBeVisible();
});

test("JSON Lines keeps valid records and opens the malformed line in source", async ({
  page,
}) => {
  await preview(page, "bad.jsonl", '{"n":1}\n[1,]\n{"n":2}');
  const tree = page.locator(".json-tree");
  await expect(tree.getByRole("button", { name: "접기" })).toHaveCount(2);
  await tree.getByText(/2줄 4열 오류/).click();
  await expect(page.locator(".json-error-line")).toContainText("[1,]");
});

test("JSON at the preview limit renders a window of rows and reaches the final value", async ({
  page,
}) => {
  const text = "[" + "0,".repeat(49997) + " 123]";
  expect(text).toHaveLength(100000);
  await preview(page, "large.json", text);
  const tree = page.locator(".json-tree");
  await expect(tree).toBeVisible();
  expect(await tree.locator(".json-line").count()).toBeLessThan(200);
  await tree.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(tree.getByText("123", { exact: true })).toBeVisible();
});

test("large malformed JSON jumps to the original source line without rendering all lines", async ({
  page,
}) => {
  await preview(page, "late.json", "\n".repeat(50000) + "]");
  const previewRoot = page.locator(".json-preview");
  await previewRoot.getByRole("button", { name: /50001줄 1열 오류/ }).click();
  await expect(
    previewRoot.locator('.json-error-line[data-line="50001"]'),
  ).toContainText("]");
  expect(await previewRoot.locator(".code-line").count()).toBeLessThan(1000);
  await previewRoot.getByRole("button", { name: "이전 줄 보기" }).click();
  await expect(
    previewRoot.locator('.code-line[data-line="50000"]'),
  ).toHaveCount(1);
});
