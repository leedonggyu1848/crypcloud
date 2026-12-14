import { test, expect, type Page } from "@playwright/test";
import { indexFixture } from "./indexFixture.ts";
import { z } from "zod";
import type { Item } from "../src/api/schemas.ts";

test.use({ channel: "chrome" });
async function fixture(page: Page) {
  const vaultId = crypto.randomUUID(),
    accountId = crypto.randomUUID();
  const folder = {
    id: crypto.randomUUID(),
    name: "대상",
    parentId: null,
    revision: 1,
    trashed: false,
  };
  const files: Item[] = ["one.txt", "two.txt", "stale.txt"].map((name) => ({
    id: crypto.randomUUID(),
    name,
    revision: 1,
    version: crypto.randomUUID(),
    folderId: null,
    mode: "PLAIN",
    mime: "text/plain",
    modified: new Date().toISOString(),
    size: 1,
    thumbnail: false,
    favorite: false,
    trashed: null,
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
      return route.fulfill({ json: indexFixture(vaultId, [folder]) });
    if (pathname === "/api/library")
      return route.fulfill({
        json: {
          vaultId,
          keyCheck: null,
          folders: [folder],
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
