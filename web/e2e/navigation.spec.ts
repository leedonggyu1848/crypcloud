import { accountAction } from "./workspace.ts";
import { test, expect, type Page } from "@playwright/test";
import { indexFixture } from "./indexFixture.ts";
import { prepare } from "./prepare.ts";
import { expectUnloadWarning } from "./unload.ts";

test.use({ channel: "chrome" });
const origin = process.env.E2E_ORIGIN!;
const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
async function mockLibrary(p: Page) {
  const vaultId = crypto.randomUUID(),
    accountId = crypto.randomUUID();
  const outer = {
    id: crypto.randomUUID(),
    parentId: null,
    name: "Outer",
    revision: 1,
    trashed: false,
  };
  const inner = {
    ...outer,
    id: crypto.randomUUID(),
    parentId: outer.id,
    name: "Inner",
  };
  const file = {
    id: crypto.randomUUID(),
    version: crypto.randomUUID(),
    folderId: inner.id,
    name: "note.txt",
    revision: 1,
    modified: new Date().toISOString(),
    size: 0,
    mode: "PLAIN",
    mime: "text/plain",
    thumbnail: false,
    trashed: null,
    playback: null,
    favorite: false,
  };
  let removed = false;
  await p.route(origin + "/api/**", async (route) => {
    const url = new URL(route.request().url());
    const folders = removed ? [outer] : [outer, inner];
    switch (url.pathname) {
      case "/api/session":
        return route.fulfill({
          json: { username: "owner", admin: true, accountId, csrf: "mock" },
        });
      case "/api/library":
        return route.fulfill({
          json: {
            vaultId,
            keyCheck: null,
            folders,
            files: url.searchParams.get("folder") === inner.id ? [file] : [],
            used: 0,
            limit: 100,
          },
        });
      case "/api/search-index":
        return route.fulfill({
          json: {
            ...indexFixture(vaultId, folders),
            removedFolders: removed ? [inner.id] : [],
          },
        });
      default:
        return route.abort();
    }
  });
  await p.goto(origin);
  await button(p, "Outer").click();
  await button(p, "Inner").click();
  await expect(button(p, "note.txt")).toBeVisible();
  return () => {
    removed = true;
  };
}
test("traversal follows visits, search, selection, panels and admin", async ({
  page: p,
}) => {
  await mockLibrary(p);
  const path = p.locator(".path");
  await p.goBack();
  await expect(path).toContainText("Outer");
  await expect(path).not.toContainText("Inner");
  await p.goForward();
  await expect(path).toContainText("Inner");
  const input = p.locator(".search input");
  await input.pressSequentially("note");
  await p.goBack();
  await expect(input).toHaveValue("");
  await p.goForward();
  await expect(input).toHaveValue("note");
  await button(p, "선택").click();
  await button(p, "note.txt").click();
  await button(p, "파일 이동").click();
  await p.goBack();
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await expect(button(p, "note.txt")).toHaveAttribute("aria-pressed", "true");
  await p.goBack();
  await expect(button(p, "선택")).toBeVisible();
  await button(p, "업로드").click();
  await p.keyboard.press("Escape");
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await p.goBack();
  await expect(input).toHaveValue("");
  await p.evaluate(() => {
    document.querySelector<HTMLElement>(".library")!.style.minHeight = "2600px";
    window.scrollTo(0, 420);
  });
  await expect.poll(() => p.evaluate(() => scrollY)).toBe(420);
  await accountAction(p, "관리 콘솔");
  await expect(p.locator(".console")).toBeVisible();
  expect(
    await p.evaluate(() =>
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "/", cancelable: true }),
      ),
    ),
  ).toBe(true);
  await p.goBack();
  await expect(path).toBeVisible();
  await expect(path).toContainText("Inner");
  await expect.poll(() => p.evaluate(() => scrollY)).toBe(420);
  await p.goForward();
  await expect(p.locator(".console")).toBeVisible();
});
test("falls back to the nearest surviving ancestor", async ({ page: p }) => {
  const remove = await mockLibrary(p);
  await button(p, "휴지통").click();
  remove();
  await p.goBack();
  await expect(p.getByRole("alert")).toContainText("폴더가 삭제");
  await expect(p.locator(".path")).toContainText("Outer");
  await expect(p.locator(".path")).not.toContainText("Inner");
});
test("locked folders prompt for keys and history stays private after sign out", async ({
  page: p,
}) => {
  const unlock = await prepare(p);
  await button(p, "새 폴더").click();
  await p.fill("[name=title]", "private-node");
  await p.check("[name=protect]");
  await button(p, "만들기").click();
  await p.locator(".dirs").getByText("private-node").click();
  await expect(p.locator(".path")).toContainText("private-node");
  await p.locator(".search input").fill("private-node");
  const recorded = await p.evaluate(() =>
    JSON.stringify([location.href, history.state, document.title]),
  );
  expect(recorded).not.toContain("private-node");
  await p.locator(".search input").clear();
  await button(p, "내 저장소").click();
  await p.getByTitle("키 잠금").click();
  await p.goBack();
  await expect(p.getByRole("dialog")).toBeVisible();
  await unlock();
  await expect(p.locator(".path")).toContainText("private-node");
  await accountAction(p, "로그아웃");
  await expect(p.locator("[name=password]")).toBeVisible();
  await p.goBack();
  await expect(p.locator("[name=password]")).toBeVisible();
  await expect(p.locator(".library")).toHaveCount(0);
});

test("back leaves an active operation in place and honors a canceled leave", async ({
  page: p,
}) => {
  await mockLibrary(p);
  await button(p, "새 폴더").click();
  await p.fill("[name=title]", "next");
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  await p.route(origin + "/api/folders", async (route) => {
    await ready;
    await route.fulfill({ status: 409 });
  });
  await button(p, "만들기").click();
  await expect(p.locator(".workspace")).toHaveAttribute("aria-busy", "true");
  const view = () => p.evaluate(() => JSON.stringify(history.state));
  const panel = await view();
  try {
    await expectUnloadWarning(p, true);
    await p.goBack();
    await expect.poll(view).toBe(panel);
    await expect(p.getByRole("dialog")).toBeVisible();
  } finally {
    release();
  }
  await expect(p.locator(".workspace")).toHaveAttribute("aria-busy", "false");
  await expectUnloadWarning(p, false);
  await p.evaluate(() =>
    window.addEventListener("workspace-leave", (e) => e.preventDefault(), {
      once: true,
    }),
  );
  await p.goBack();
  await expect.poll(view).toBe(panel);
  await expect(p.getByRole("dialog")).toBeVisible();
  await p.goBack();
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await expect(p.locator(".path")).toContainText("Inner");
});

test("context menu traversal keeps the file list in place", async ({
  page: p,
}) => {
  await mockLibrary(p);
  await button(p, "note.txt").click({ button: "right" });
  const menu = p.getByRole("menu");
  await expect(menu).toBeVisible();
  await p.goBack();
  await expect(menu).toHaveCount(0);
  await expect(p.locator(".path")).toContainText("Inner");
  await p.goForward();
  await expect(menu).toBeVisible();
  await p.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await p.goBack();
  await expect(p.locator(".path")).not.toContainText("Inner");
});

test("deep breadcrumbs stay on one line and reveal drop targets and keyboard links", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await prepare(page);
  const parents = [
    "첫 번째 폴더",
    "두 번째 폴더",
    "경로에 표시하기에 긴 바로 윗단계 폴더 이름",
    "좁은 화면의 마지막 폴더 이름",
  ];
  const path = page.getByRole("navigation", { name: "폴더 경로" });
  for (const name of parents) {
    await button(page, "새 폴더").click();
    const title = page.locator("[name=title]");
    await title.fill(name);
    await title.press("Enter");
    await page
      .locator(".dirs")
      .getByRole("button", { name, exact: true })
      .click();
  }
  const all = button(page, "전체 경로 보기");
  await expect(all).toBeVisible();
  await expect(path.locator('[aria-current="location"]')).toHaveText(
    parents[3]!,
  );
  expect(await path.evaluate((el) => el.clientHeight)).toBeLessThanOrEqual(44);
  expect(await path.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  const first = path.getByRole("button", { name: parents[0]!, exact: true });
  await expect(first).toBeHidden();
  await all.press("Enter");
  await expect(first).toBeVisible();
  await first.press("Escape");
  await expect(all).toBeFocused();
  await expect(first).toBeHidden();
  await button(page, "업로드").click();
  await page.locator("input[type=file]").setInputFiles({
    name: "move.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("transfer"),
  });
  await button(page, "1개 업로드").click();
  const file = button(page, "move.txt");
  await file.dragTo(all);
  await expect(first).toBeVisible();
  await file.dragTo(first);
  await expect(file).toBeHidden();
  await first.click();
  await expect(file).toBeVisible();
  await expect(all).toBeHidden();
});
