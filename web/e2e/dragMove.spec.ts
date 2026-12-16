import { test, expect, type Page } from "@playwright/test";
import { indexFixture } from "./indexFixture.ts";
import { z } from "zod";
import type { Item } from "../src/api/schemas.ts";

test.use({ channel: "chrome" });
async function fixture(
  page: Page,
  { extra = 0, trash = false, locked = false, folderCount = 1 } = {},
) {
  const vaultId = crypto.randomUUID(),
    accountId = crypto.randomUUID();
  const folders = Array.from({ length: folderCount }, (_, i) => ({
    id: crypto.randomUUID(),
    name: i ? "폴더 " + i : "대상",
    parentId: null,
    revision: 1,
    trashed: trash,
  }));
  const files: Item[] = [
    "one.txt",
    "two.txt",
    "stale.txt",
    ...Array.from({ length: extra }, (_, i) => i + ".txt"),
  ].map((name) => ({
    id: crypto.randomUUID(),
    name,
    revision: 1,
    version: crypto.randomUUID(),
    folderId: null,
    mode: locked ? "ENCRYPTED" : "PLAIN",
    mime: "text/plain",
    modified: new Date().toISOString(),
    size: 1,
    thumbnail: false,
    favorite: false,
    trashed: trash ? new Date().toISOString() : null,
    playback: null,
  }));
  const writes: string[][] = [];
  await page.route(/^https?:\/\/[^/]+\/api\//, (route) => {
    const req = route.request();
    const { pathname, searchParams } = new URL(req.url());
    if (pathname === "/api/session")
      return route.fulfill({
        json: { username: "demo", accountId, csrf: "mock" },
      });
    if (pathname === "/api/search-index")
      return route.fulfill({ json: indexFixture(vaultId, folders) });
    if (pathname === "/api/library")
      return route.fulfill({
        json: {
          vaultId,
          keyCheck: null,
          folders,
          files: files.filter(
            (file) => file.folderId === searchParams.get("folder"),
          ),
          used: 3,
          limit: 100,
        },
      });
    if (pathname === "/api/files/move") {
      const ids = z
        .array(z.object({ id: z.string() }))
        .parse(req.postDataJSON())
        .map((row) => row.id);
      writes.push(ids);
      const failed: string[] = [];
      for (const file of files.filter((entry) => ids.includes(entry.id))) {
        if (file.name === "stale.txt") failed.push(file.id);
        else {
          file.revision++;
          file.folderId = searchParams.get("folderId");
        }
      }
      return route.fulfill({ json: failed });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto(process.env.E2E_ORIGIN!);
  return writes;
}

test("file drags move to folders and breadcrumbs, keeping only failed selections", async ({
  page,
}) => {
  const writes = await fixture(page);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const one = button("one.txt"),
    folder = button("대상"),
    root = button("내 저장소");
  await one.dragTo(root);
  await one.dragTo(page.locator(".row.head"));
  expect(writes).toHaveLength(0);
  await expect(page.getByRole("dialog")).toBeHidden();
  await one.dragTo(folder);
  await expect(one).toBeHidden();
  await folder.click();
  await one.dragTo(root);
  await expect(one).toBeHidden();
  await root.click();
  await expect(one).toBeVisible();
  await button("선택").click();
  await page.getByLabel("전체 선택").check();
  await one.dragTo(folder);
  await expect(page.getByRole("alert")).toContainText(
    /stale.txt.*파일 변경 또는 삭제/,
  );
  await expect(page.locator(".filename")).toHaveCount(1);
  await expect(button("stale.txt")).toHaveAttribute("aria-pressed", "true");
  expect(writes.map((ids) => ids.length)).toEqual([1, 1, 3]);
});

test("OS file drops on a folder still open the upload panel", async ({
  page,
}) => {
  const writes = await fixture(page);
  const transfer = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File(["plain"], "external.txt", { type: "text/plain" }));
    return data;
  });
  await page
    .locator(".dirs [data-drop-folder]")
    .dispatchEvent("drop", { dataTransfer: transfer });
  await expect(page.getByRole("dialog")).toContainText("external.txt");
  expect(writes).toHaveLength(0);
});

async function bounds(page: Page, selector: string, index = 0) {
  const box = await page.locator(selector).nth(index).boundingBox();
  if (!box) throw Error(selector);
  return box;
}

async function selectRows(page: Page, from: number, to: number) {
  const a = await bounds(page, "article", from);
  const b = await bounds(page, "article", to);
  await page.mouse.move(a.x - 5, a.y + 10);
  await page.mouse.down();
  await page.mouse.move(b.x + 25, b.y + 20);
  await expect(page.locator(".selection-box")).toBeVisible();
  await page.mouse.up();
  await expect(page.locator(".selection-box")).toBeHidden();
}

test("empty-space drags replace or extend the selection and preserve history", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await fixture(page);
  const first = await bounds(page, "article");
  await page.mouse.click(first.x - 5, first.y + 10);
  await expect(page.getByLabel("전체 선택")).toBeHidden();
  await selectRows(page, 1, 0);
  const selected = page.locator(".filename[aria-pressed=true]");
  await expect(selected).toHaveCount(2);
  for (const key of ["Control", "Shift", "Meta"]) {
    await page.keyboard.down(key);
    await selectRows(page, 2, 2);
    await page.keyboard.up(key);
    await expect(selected).toHaveCount(3);
    await selectRows(page, 0, 1);
    await expect(selected).toHaveCount(2);
  }
  await page.goBack();
  await expect(page.getByLabel("전체 선택")).toBeHidden();
  await page.goForward();
  await expect(selected).toHaveCount(2);
});

test("grid gaps start selection in just the intersected column", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 1100 });
  await fixture(page, { extra: 3 });
  await page.getByTitle("격자 보기").click();
  const folder = await bounds(page, ".dirs .card");
  const second = await bounds(page, ".card", 1);
  expect(second.y).toBeCloseTo(folder.y, 0);
  expect(second.x).toBeGreaterThan(folder.x);
  expect(second.height).toBeCloseTo(folder.height, 0);
  await expect(page.locator(".card").nth(1)).toHaveAttribute(
    "data-drag-file",
    /.+/,
  );
  const fifth = await bounds(page, ".card", 4);
  await page.mouse.move(second.x - 5, second.y + 15);
  await page.mouse.down();
  await page.mouse.move(fifth.x + 15, fifth.y + 30);
  await page.mouse.up();
  await expect(page.locator(".filename[aria-pressed=true]")).toHaveCount(2);
  // The folder occupies the first cell, followed by the files.
  for (const index of [0, 3])
    await expect(page.locator(".filename").nth(index)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
});

test("edge scrolling includes unmounted rows in the selected count", async ({
  page,
}) => {
  await fixture(page, { extra: 95 });
  const first = await bounds(page, "article");
  const id = await page
    .locator("article")
    .first()
    .getAttribute("data-drag-file");
  const original = page.locator(`article[data-drag-file="${id}"] .filename`);
  await page.mouse.move(first.x - 5, first.y + 10);
  await page.mouse.down();
  await page.mouse.move(first.x + 60, page.viewportSize()!.height - 4);
  await expect(original).toHaveCount(0, { timeout: 15000 });
  await page.mouse.up();
  await expect(
    page.locator(".filename[aria-pressed=true]").first(),
  ).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(original).toHaveAttribute("aria-pressed", "true");
});

test("trash selection can span folders and files", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await fixture(page, { trash: true });
  await page.getByTitle("휴지통", { exact: true }).click();
  const folder = await bounds(page, ".dirs > div");
  const first = await bounds(page, "article");
  await page.mouse.move(folder.x - 5, folder.y + 5);
  await page.mouse.down();
  await page.mouse.move(first.x + 35, first.y + 20);
  await page.mouse.up();
  await expect(page.getByLabel("폴더 선택")).toBeChecked();
  await expect(page.locator(".filename[aria-pressed=true]")).toHaveCount(1);
});

test("locked files alone cannot start a selection drag", async ({ page }) => {
  await fixture(page, { locked: true });
  const first = await bounds(page, "article");
  await page.mouse.move(first.x - 5, first.y + 10);
  await page.mouse.down();
  await page.mouse.move(first.x + 50, first.y + 40);
  await page.mouse.up();
  await expect(page.getByTitle("선택", { exact: true })).toBeVisible();
});

test("empty-space context menu and touch long-press remain available", async ({
  page,
}) => {
  await fixture(page);
  const first = await bounds(page, "article");
  const x = first.x - 5,
    y = first.y + 10;
  await page.mouse.click(x, y, { button: "right" });
  const menu = page.getByRole("menu", { name: "목록 작업 메뉴" });
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await page.locator(".file-list").dispatchEvent("pointerdown", {
    pointerType: "touch",
    isPrimary: true,
    pointerId: 7,
    clientX: x,
    clientY: y,
  });
  await expect(menu).toBeVisible();
  await expect(page.getByLabel("전체 선택")).toBeHidden();
});

test("large folders and files share the same virtual rows in both layouts", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 730 });
  await fixture(page, { folderCount: 81 });
  const dirs = page.locator("[data-kind=folder]");
  const files = page.locator("[data-drag-file]");
  for (const layout of ["목록", "격자"]) {
    await expect(dirs.first()).toBeInViewport();
    await expect(files).toHaveCount(0);
    await page.evaluate(async (grid) => {
      if (grid) {
        document
          .querySelector<HTMLButtonElement>('[title="격자 보기"]')!
          .click();
        // A scroll on the first frame must already use the grid's full height.
        await new Promise(requestAnimationFrame);
      }
      window.scrollTo(0, document.body.scrollHeight);
    }, layout === "격자");
    await expect(files.last()).toBeInViewport();
    await expect(files).toHaveCount(3);
    const lastFolder = await dirs.last().boundingBox();
    const firstFile = await files.first().boundingBox();
    expect(firstFile!.height).toBeCloseTo(lastFolder!.height, 0);
    if (layout === "격자") expect(firstFile!.y).toBeCloseTo(lastFolder!.y, 0);
    else
      expect(firstFile!.y).toBeCloseTo(lastFolder!.y + lastFolder!.height, 0);
    await page.evaluate(() => window.scrollTo(0, 0));
  }
});
