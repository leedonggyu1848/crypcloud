import { button, uploadAndPreview } from "./workspace.ts";
import { decide } from "./decision.ts";
import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { snapshotSchema } from "../src/api/schemas.ts";
import { csrfHeaders } from "./csrf.ts";
import { disposableOrigin } from "./origin.ts";
import { prepare } from "./prepare.ts";
import { expectUnloadWarning } from "./unload.ts";

test.use({ channel: "chrome" });
const api = process.env.E2E_ORIGIN + "/api";
async function original(page: Page) {
  const result = await page.request.get(api + "/library");
  return snapshotSchema.parse(await result.json()).files[0]!;
}
async function open(page: Page, buffer: Buffer, plain = false) {
  await prepare(page);
  await uploadAndPreview(
    page,
    "note.txt",
    "application/octet-stream",
    buffer,
    plain,
  );
}
async function edit(page: Page) {
  await button(page, "편집").click();
  await expect(page.getByRole("dialog")).toHaveAccessibleName("문서 편집");
  await expect(page.getByLabel("파일 내용")).toBeFocused();
  await page.keyboard.press("Control+Home");
  await page.keyboard.insertText("edited-");
  await expect(button(page, "저장")).toBeEnabled();
}

test("encrypted edit preserves BOM, line endings and logical file", async ({
  page,
}) => {
  const buffer = Buffer.from("\ufeffone\r\ntwo\r\n");
  await open(page, buffer);
  const before = await original(page);
  await edit(page);
  await button(page, "닫기").click();
  await decide(page, false);
  await expect(page.getByLabel("파일 내용")).toContainText("edited-");
  await page.keyboard.press("Control+s");
  await expect(page.getByRole("dialog")).toBeHidden();
  const after = await original(page);
  expect(after).toMatchObject({
    id: before.id,
    mode: "ENCRYPTED",
    mime: "application/octet-stream",
    size: 65536,
  });
  expect(after.version).not.toEqual(before.version);
  await page.evaluate(() =>
    Reflect.deleteProperty(window, "showSaveFilePicker"),
  );
  await button(page, "note.txt").click();
  const download = page.waitForEvent("download");
  await button(page, "다운로드").click();
  expect(await readFile(await (await download).path())).toEqual(
    Buffer.from("\ufeffedited-one\r\ntwo\r\n"),
  );
  await button(page, "note.txt").click();
  await page.getByText("이전 버전", { exact: true }).click();
  await button(page, "버전 복원").click();
  await decide(page);
  await expect
    .poll(async () => (await original(page)).version)
    .toEqual(before.version);
});

test("plain edit requires explicit approval after a concurrent revision", async ({
  page,
}) => {
  await open(page, Buffer.from("plain"), true);
  await edit(page);
  const before = await original(page);
  const res = await page.request.put(
    api +
      "/files/" +
      before.id +
      "/favorite?enabled=true&revision=" +
      before.revision,
    { headers: await csrfHeaders(page.request, disposableOrigin()) },
  );
  expect(res.ok()).toBeTruthy();
  await button(page, "저장").click();
  await button(page, "다른 이름으로 저장").click();
  const prompt = page.getByRole("alertdialog", { name: "다른 이름으로 저장" });
  const name = prompt.getByRole("textbox");
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("note.txt");
  await name.press("Escape");
  await expect(prompt).toBeHidden();
  await expect(button(page, "최신 내용 다시 열기")).toBeEnabled();
  expect((await original(page)).version).toBe(before.version);
  await button(page, "그래도 덮어쓰기").click();
  await expect(page.getByRole("dialog")).toBeHidden();
  const after = await original(page);
  expect(after).toMatchObject({ mode: "PLAIN", favorite: true, id: before.id });
  expect(after.version).not.toBe(before.version);
});

test("partial text previews cannot be edited", async ({ page }) => {
  await open(page, Buffer.alloc(100001, 65));
  await expect(page.getByText(/앞부분만 표시합니다/)).toBeVisible();
  await expect(button(page, "편집")).toHaveCount(0);
});

test("context menu edits guard browser history and failed previews leave no replacement target", async ({
  page,
}) => {
  await open(page, Buffer.from("start"));
  await button(page, "닫기").click();
  const file = button(page, "note.txt");
  await file.click({ button: "right" });
  await expect(page.getByRole("menu")).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await file.click({ button: "right" });
  await page.getByRole("menuitem", { name: "편집", exact: true }).click();
  await page.getByLabel("파일 내용").press("End");
  await page.keyboard.insertText(" unsaved");
  await expect(button(page, "저장")).toBeEnabled();
  await expectUnloadWarning(page, true);
  await page.goBack();
  await decide(page, false);
  await expect(page.getByLabel("파일 내용")).toContainText("unsaved");
  await expectUnloadWarning(page, true);
  await button(page, "닫기").click();
  await decide(page);
  await expectUnloadWarning(page, false);
  await page.route("**/parts/0", (route) => route.fulfill({ status: 404 }));
  await file.click({ button: "right" });
  await page.getByRole("menuitem", { name: /열기/ }).click();
  await expect(page.getByRole("alert")).toContainText(
    "항목을 찾을 수 없습니다",
  );
  await button(page, "새 폴더").click();
  await page.fill("[name=title]", "archive");
  await button(page, "만들기").click();
  await expect(page.locator(".dirs")).toContainText("archive");
  await expect(file).toBeVisible();
});

test("discarding across several history entries asks once and clears the draft warning", async ({
  page,
}) => {
  await prepare(page);
  await button(page, "동영상").click();
  await button(page, "전체 파일").click();
  await uploadAndPreview(page, "note.txt", "text/plain", "start");
  await edit(page);
  await expectUnloadWarning(page, true);
  await page.goBack();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  const refreshed = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/library",
  );
  await page.evaluate(() =>
    window.dispatchEvent(new Event("copy-job-finished")),
  );
  await refreshed;
  await page.goForward();
  await expect(page.getByRole("alertdialog")).toBeHidden();
  await expect(page.getByLabel("파일 내용")).toContainText("edited-start");
  await page.evaluate(() => history.go(-2));
  await decide(page);
  await expect(page.getByRole("alertdialog")).toBeHidden();
  await expect(button(page, "동영상")).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expectUnloadWarning(page, false);
});

test("a narrow editor wraps a long line without marking it as edited", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 670 });
  const line =
    "긴 문장이 화면을 벗어나지 않도록 입력 영역의 폭에 맞춰 표시하는지 확인합니다. ".repeat(
      5,
    );
  await open(page, Buffer.from(line), true);
  await button(page, "편집").click();
  const input = page.getByLabel("파일 내용");
  await expect(input).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveAccessibleName("문서 편집");
  await expect(input.locator(".cm-line")).toHaveCount(1);
  await expect(button(page, "저장")).toBeDisabled();
  await expect
    .poll(() =>
      page
        .locator(".cm-scroller")
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    )
    .toBeLessThanOrEqual(1);
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(input).toBeFocused();
});
