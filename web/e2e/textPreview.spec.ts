import { uploadAndPreview } from "./workspace.ts";
import { expect, test } from "@playwright/test";
import { prepare } from "./prepare.ts";

test.use({ channel: "chrome" });

test("renders GFM Markdown, TOC, source toggle, XSS sanitization, and deferred external images", async ({
  page,
}) => {
  await prepare(page);
  let externalRequests = 0;
  await page.context().route("https://external.invalid/**", (route) => {
    if (!route.request().url().endsWith("/favicon.ico")) externalRequests++;
    return route.fulfill({
      status: 200,
      contentType: "image/png",
      body: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    });
  });

  const md = [
    "# 첫 번째 섹션",
    "",
    "## 두 번째 섹션",
    "",
    "~~취소선~~ [외부](https://example.com) [위험](javascript:window.__xss=1)",
    "",
    "<script>window.__xss = 2</script>",
    '<img src="x" onerror="window.__xss = 3">',
    '<iframe src="https://external.invalid/frame"></iframe>',
    "",
    "- [x] 완료 작업",
    "- [ ] 남은 작업",
    "",
    "| 항목 | 상태 |",
    "| --- | --- |",
    "| GFM | OK |",
    "",
    "[![외부 이미지](https://external.invalid/pixel.png)](https://external.invalid/link)",
    "![인라인](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=)",
    "",
    "```ts",
    "const answer: number = 42;",
    "```",
  ].join("\n");

  await uploadAndPreview(page, "guide.md", "text/markdown", md);

  const body = page.locator(".md-body");
  await expect(body).toBeVisible();
  await expect(page.getByRole("navigation", { name: "목차" })).toBeVisible();
  await expect(body.locator("del")).toHaveText("취소선");
  await expect(body.locator("table")).toContainText("GFM");
  await expect(body.locator('input[type="checkbox"]')).toHaveCount(2);
  await expect(body.locator(".md-code-block .tok-keyword")).toContainText(
    "const",
  );

  // External link security attributes and XSS immunity
  const externalLink = body.getByRole("link", { name: "외부", exact: true });
  await expect(externalLink).toHaveAttribute("target", "_blank");
  await expect(externalLink).toHaveAttribute("rel", "noopener noreferrer");
  await expect(body.getByRole("link", { name: "위험" })).toHaveCount(0);
  await expect(body.locator("script, iframe, style")).toHaveCount(0);
  expect(await page.evaluate(() => "__xss" in window)).toBe(false);

  // External image is blocked until user clicks load button
  expect(externalRequests).toBe(0);
  await expect(body.locator('img[src^="data:image/png"]')).toHaveCount(1);
  await expect(body.locator('img[src^="https:"]')).toHaveCount(0);
  const opened = page.context().waitForEvent("page");
  await body.getByRole("button", { name: "이미지 불러오기" }).click();
  const imagePage = await opened;
  await expect(imagePage).toHaveURL("https://external.invalid/pixel.png");
  expect(await imagePage.evaluate(() => window.opener === null)).toBe(true);
  expect(externalRequests).toBe(1);
  await imagePage.close();
  await page.bringToFront();

  // Switch to source view with Markdown syntax highlighting and 1-based line numbers
  await page.getByRole("button", { name: "원문 보기" }).click();
  const codeView = page.locator(".code-view");
  await expect(codeView.locator('[data-line="1"]')).toContainText(
    "# 첫 번째 섹션",
  );
  await expect(codeView.locator(".tok-heading").first()).toBeVisible();
});

test("highlights code and CSV with 1-based data-line attributes, copy-free gutter, and wrap toggle", async ({
  page,
}) => {
  await prepare(page);

  const tsCode = [
    "export const greet = (name: string) => {",
    "  return `hello ${name}`;",
    "};",
  ].join("\n");

  await uploadAndPreview(page, "app.ts", "text/plain", tsCode);

  const codeView = page.locator(".code-view");
  await expect(codeView.locator(".tok-keyword").first()).toContainText(
    "export",
  );
  await expect(codeView.locator('[data-line="1"]')).toBeVisible();
  await expect(codeView.locator('[data-line="2"]')).toBeVisible();
  await expect(codeView.locator('[data-line="3"]')).toBeVisible();

  // Line numbers are excluded from selection/copy
  const selected = await codeView.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    return sel?.toString() ?? "";
  });
  expect(selected).toBe(tsCode);

  // Line wrap toggle
  const wrapButton = page.getByRole("button", { name: "줄바꿈" });
  await expect(wrapButton).toHaveAttribute("aria-pressed", "false");
  await wrapButton.click();
  await expect(wrapButton).toHaveAttribute("aria-pressed", "true");
  await expect(codeView).toHaveClass(/code-wrap/);

  await page.keyboard.press("Escape");

  // CSV column coloring
  await uploadAndPreview(page, "data.csv", "text/csv", "col1,col2,col3\na,b,c");
  await expect(page.locator(".code-view .tok-col-0").first()).toBeVisible();
  await expect(page.locator(".code-view .tok-col-1").first()).toBeVisible();
  await expect(page.locator(".code-view .tok-col-2").first()).toBeVisible();
});

test("mobile Markdown starts with the document and keeps navigation available", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 670 });
  await prepare(page);
  await uploadAndPreview(
    page,
    "notes.md",
    "text/markdown",
    "# 회의록\n\n## 안건\n\n확인할 내용",
  );
  const toc = page.getByRole("navigation", { name: "목차" });
  const section = toc.getByRole("button", { name: "안건" });
  await expect(toc).toBeVisible();
  await expect(section).toBeHidden();
  await expect(page.getByRole("heading", { name: "회의록" })).toBeInViewport();
  await toc.locator("summary").click();
  await expect(section).toBeVisible();
  await section.click();
  await page.getByRole("button", { name: "원문 보기" }).click();
  await page.getByRole("button", { name: "서식 보기" }).click();
  await expect(toc).toBeVisible();
});

test("Prettier edits only the draft, undoes in one step and preserves invalid input", async ({
  page,
}) => {
  await prepare(page);
  const raw = '{"items":[1,2],"id":9007199254740993}';
  await uploadAndPreview(page, "data.json", "application/json", raw);
  await page.getByTitle("편집").click();
  const editor = page.getByLabel("파일 내용");
  const format = page.getByRole("button", { name: "Prettier" });
  const save = page.getByRole("button", { name: "저장", exact: true });
  await format.click();
  await expect(save).toBeEnabled();
  await expect(editor).toContainText('"id": 9007199254740993');
  await editor.press("Control+z");
  await expect(editor).toHaveText(raw);
  await expect(save).toBeDisabled();
  await page.evaluate(() => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (ms) => {
      if (ms !== 15000) return timeout(ms);
      AbortSignal.timeout = timeout;
      return timeout(0);
    };
  });
  await format.click();
  await expect(page.getByRole("alert")).toContainText(
    "서식 정리 시간이 초과되었습니다.",
  );
  await expect(editor).toHaveText(raw);
  await expect(save).toBeDisabled();
  await editor.press("Control+End");
  await editor.press("Backspace");
  await format.click();
  await expect(page.getByText(/서식을 적용할 수 없습니다/)).toBeVisible();
  await expect(editor).toHaveText(raw.slice(0, -1));
});
