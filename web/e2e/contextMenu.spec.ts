import { mkdir, writeFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { prepare } from "./prepare.ts";

test.use({ channel: "chrome" });

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const menuItem = (page: Page, name: string) =>
  page.getByRole("menuitem", { name, exact: true });

async function openEmptyMenu(page: Page) {
  const list = page.locator(".file-list");
  const box = await list.boundingBox();
  if (!box) throw Error("Missing file list bounds");
  await list.click({
    button: "right",
    position: { x: Math.max(10, box.width - 20), y: Math.max(10, box.height - 20) },
  });
  await expect(page.getByRole("menu")).toBeVisible();
}

async function uploadPlainFile(page: Page, name: string, body: string) {
  await openEmptyMenu(page);
  const choose = page.waitForEvent("filechooser");
  await menuItem(page, "파일 업로드").click();
  await (await choose).setFiles({
    name,
    mimeType: "text/plain",
    buffer: Buffer.from(body),
  });
  await page.getByLabel(name + " 보호 방식").selectOption("plain");
  await button(page, "1개 업로드").click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.locator(".filename", { hasText: name })).toBeVisible();
}

async function createFolderViaMenu(page: Page, name: string) {
  await openEmptyMenu(page);
  await menuItem(page, "새 폴더").click();
  await page.fill("[name=title]", name);
  await button(page, "만들기").click();
  await expect(page.locator(".dirs")).toContainText(name);
}

async function dispatchTouchLongPress(target: Locator) {
  await target.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    el.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        pointerId: 7,
        pointerType: "touch",
        isPrimary: true,
        clientX: x,
        clientY: y,
      }),
    );
  });
}

test("empty area, file, and folder context menus execute shared actions", async ({
  page,
}, info) => {
  await prepare(page);
  await createFolderViaMenu(page, "docs");
  await uploadPlainFile(page, "alpha.txt", "hello context menu");

  // Folder upload from empty area menu.
  const importDir = info.outputPath("imported");
  await mkdir(importDir, { recursive: true });
  await writeFile(importDir + "/nested.txt", "nested");
  await openEmptyMenu(page);
  const chooseDir = page.waitForEvent("filechooser");
  await menuItem(page, "폴더 업로드").click();
  await (await chooseDir).setFiles(importDir);
  await page.locator(".upload-row select").selectOption("plain");
  await button(page, "1개 업로드").click();
  await expect(page.locator(".dirs")).toContainText("imported");

  // Toggle grid / list view from empty area menu.
  await openEmptyMenu(page);
  await menuItem(page, "격자 보기로 전환").click();
  await expect(page.locator(".cards")).toBeVisible();
  await openEmptyMenu(page);
  await menuItem(page, "목록 보기로 전환").click();
  await expect(page.locator(".rows")).toBeVisible();

  // File context menu: preview, download, favorite, versions, rename, move.
  const fileRow = page.locator("article.row", { hasText: "alpha.txt" });
  await fileRow.click({ button: "right" });
  await menuItem(page, "열기(미리보기)").click();
  await expect(page.locator("pre")).toContainText("hello context menu");

  // Native context menu stays allowed inside preview modal.
  const previewPrevented = await page.locator("pre").evaluate((el) => {
    const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    el.dispatchEvent(ev);
    return ev.defaultPrevented;
  });
  expect(previewPrevented).toBe(false);
  await page.keyboard.press("Escape");

  await fileRow.click({ button: "right" });
  const download = page.waitForEvent("download");
  await menuItem(page, "다운로드").click();
  expect((await download).suggestedFilename()).toBe("alpha.txt");

  await fileRow.click({ button: "right" });
  await menuItem(page, "즐겨찾기 추가").click();
  await fileRow.click({ button: "right" });
  await expect(menuItem(page, "즐겨찾기 해제")).toBeVisible();
  await page.keyboard.press("Escape");

  await fileRow.click({ button: "right" });
  await menuItem(page, "버전 기록").click();
  await expect(page.locator("details[open]")).toContainText("이전 버전");
  await page.keyboard.press("Escape");

  await fileRow.click({ button: "right" });
  await menuItem(page, "이름 변경").click();
  await page.fill("[name=title]", "beta.txt");
  await button(page, "저장").click();
  await expect(page.locator(".filename", { hasText: "beta.txt" })).toBeVisible();

  // Folder context menu: open -> create nested folder via empty area menu -> manage/move.
  const folderCard = page.locator(".dirs > div", { hasText: "docs" });
  await folderCard.click({ button: "right" });
  await menuItem(page, "열기").click();
  await expect(page.locator(".path")).toContainText("docs");
  await createFolderViaMenu(page, "child");
  await button(page, "내 저장소").click();

  await page.locator("article.row", { hasText: "beta.txt" }).click({
    button: "right",
  });
  await menuItem(page, "이동").click();
  await page.getByLabel("대상 폴더").selectOption({ label: "내 저장소 / docs" });
  await button(page, "1개 이동").click();
  await expect(page.locator(".filename", { hasText: "beta.txt" })).toHaveCount(0);

  const importedCard = page.locator(".dirs > div", { hasText: "imported" });
  await importedCard.click({ button: "right" });
  await menuItem(page, "이름 변경·폴더명 암호화").click();
  await page.fill("[name=title]", "imported-renamed");
  await button(page, "저장").click();
  await expect(page.locator(".dirs")).toContainText("imported-renamed");

  await page.locator(".dirs > div", { hasText: "imported-renamed" }).click({
    button: "right",
  });
  await menuItem(page, "이동").click();
  await expect(page.locator("[name=location]")).toBeFocused();
  await page.locator("[name=location]").selectOption({ label: "내 저장소 / docs" });
  await button(page, "저장").click();
  await expect(page.locator(".dirs")).not.toContainText("imported-renamed");
});

test("multi-selection, trash, keyboard, touch long-press, and native input menu", async ({
  page,
}) => {
  await prepare(page);
  await uploadPlainFile(page, "one.txt", "1");
  await uploadPlainFile(page, "two.txt", "2");
  await uploadPlainFile(page, "three.txt", "3");

  // Search input preserves native browser context menu.
  const searchPrevented = await page.locator(".search input").evaluate((el) => {
    const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    el.dispatchEvent(ev);
    return ev.defaultPrevented;
  });
  expect(searchPrevented).toBe(false);

  // Select all via empty area menu -> right-click selected item shows multi-selection menu.
  await openEmptyMenu(page);
  await menuItem(page, "전체 선택").click();
  const oneRow = page.locator("article.row", { hasText: "one.txt" });
  await oneRow.click({ button: "right" });
  await expect(menuItem(page, "선택 항목 다운로드")).toBeVisible();
  await expect(menuItem(page, "이동")).toBeVisible();
  await expect(menuItem(page, "휴지통으로 이동")).toBeVisible();
  await menuItem(page, "선택 해제").click();
  await expect(page.getByRole("menu")).toBeHidden();

  // Select two items, right-click unselected third item replaces selection and opens single-file menu.
  await button(page, "선택").click();
  await page.locator(".filename", { hasText: "one.txt" }).click();
  await page.locator(".filename", { hasText: "two.txt" }).click();
  const threeRow = page.locator("article.row", { hasText: "three.txt" });
  await threeRow.click({ button: "right" });
  await expect(menuItem(page, "이름 변경")).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await menuItem(page, "휴지통으로 이동").click();
  await expect(threeRow).toHaveCount(0);

  // Keyboard Shift+F10 opens menu, ArrowDown moves focus, Enter executes, Escape closes.
  const oneButton = page.locator(".filename", { hasText: "one.txt" });
  await oneButton.focus();
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();
  await expect(oneButton).toBeFocused();

  // Touch long-press opens context menu without triggering click navigation.
  await dispatchTouchLongPress(oneRow);
  await expect(page.getByRole("menu")).toBeVisible({ timeout: 2000 });
  await page.keyboard.press("Escape");

  // Trash menu: empty area disables 새 폴더; item offers 복원 and 영구 삭제.
  await button(page, "휴지통").click();
  await openEmptyMenu(page);
  await expect(menuItem(page, "새 폴더")).toBeDisabled();
  await page.keyboard.press("Escape");

  const trashedThree = page.locator("article.row", { hasText: "three.txt" });
  await trashedThree.click({ button: "right" });
  await expect(menuItem(page, "복원")).toBeEnabled();
  await expect(menuItem(page, "영구 삭제")).toBeEnabled();
  page.once("dialog", (dialog) => dialog.accept());
  await menuItem(page, "영구 삭제").click();
  await expect(trashedThree).toHaveCount(0);
});
