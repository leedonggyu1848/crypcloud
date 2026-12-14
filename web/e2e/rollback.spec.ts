import { test, expect, type Page } from "@playwright/test";
import { fixture } from "./rollbackFixture.ts";

test.use({ channel: "chrome" });

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

async function uploaded(page: Page) {
  const context = page.context();
  const origin = process.env.E2E_ORIGIN!;
  if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin))
    throw Error("Use isolated localhost");
  const { server, original, version } = await fixture(context);
  await page.goto(origin);
  const click = (name: string) => button(page, name).click();
  await click("키 관리");
  const download = page.waitForEvent("download");
  await click("키 생성");
  const key = await (await download).path();
  const chooseKey = (tab: Page) =>
    tab.locator("input[type=file]").setInputFiles(key);
  await chooseKey(page);
  await click("업로드");
  await page.locator("input[type=file]").setInputFiles({
    name: "first.txt",
    mimeType: "text/plain",
    buffer: Buffer.alloc(0),
  });
  await click("1개 업로드");
  await expect(button(page, "first.txt")).toBeVisible();
  async function openOther() {
    const other = await context.newPage();
    await other.goto(origin);
    return other;
  }
  async function rename() {
    await click("first.txt");
    await click("이름 및 위치 편집");
    await page.fill("[name=title]", "second.txt");
    await click("저장");
    await expect(button(page, "second.txt")).toBeVisible();
  }
  return { click, chooseKey, openOther, rename, server, version, original };
}

test("verified display survives forward changes and restore and blocks stale tabs and responses", async ({
  page,
}) => {
  const { click, chooseKey, openOther, rename, server, version, original } =
    await uploaded(page);
  const other = await openOther();
  await button(other, "암호화된 파일").click();
  await rename();
  await button(other, "즐겨찾기 추가").click();
  await expect(other.getByRole("alert")).toContainText("변경을 중지");
  expect(server.favorites).toBe(0);
  const renamed = server.file!;
  server.file = { ...renamed, revision: 3, version: crypto.randomUUID() };
  await page.reload();
  await click("키 관리");
  await chooseKey(page);
  await click("second.txt");
  await page.getByText("이전 버전", { exact: true }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await click("버전 복원");
  await expect(button(page, "second.txt")).toBeVisible();
  expect(server.file.version).toBe(version);
  expect(server.file.revision).toBe(4);
  await click("키 잠금");
  await expect(button(page, "암호화된 파일")).toBeVisible();
  server.file = original;
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("변경을 중지");
  await expect(page.locator(".filename")).toHaveCount(0);
});

test("an invalid name blocks writes after locking and does not advance the verified revision", async ({
  page,
}) => {
  const { click, chooseKey, rename, server } = await uploaded(page);
  await rename();
  const verified = server.file!;
  server.file = {
    ...verified,
    revision: verified.revision + 1,
    metadataId: crypto.randomUUID(),
    metadataRevision: 3,
    name: "invalid",
  };
  await page.reload();
  await click("키 관리");
  await chooseKey(page);
  await expect(page.getByRole("alert")).toContainText("파일명 인증 실패");
  await click("키 잠금");
  await click("암호화된 파일");
  const modal = page.getByRole("dialog");
  await expect(modal.getByRole("alert")).toContainText("파일명 인증 실패");
  const favorite = modal.getByRole("button", {
    name: "즐겨찾기 추가",
    exact: true,
  });
  await expect(favorite).toBeEnabled();
  await favorite.click();
  await expect(page.locator(".workspace")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await expect(modal.getByRole("alert")).toContainText("파일명 인증 실패");
  await expect(modal).toHaveAccessibleDescription(/파일명 인증 실패/);
  await expect(modal.getByRole("alert")).toBeInViewport();
  expect(server.favorites).toBe(0);
  server.file = verified;
  await page.reload();
  await click("키 관리");
  await chooseKey(page);
  await expect(button(page, "second.txt")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

for (const action of ["return", "lock", "unlock"] as const) {
  test(`verified display refreshes after another tab renames on ${action}`, async ({
    page,
  }) => {
    const { chooseKey, openOther, rename } = await uploaded(page);
    const other = await openOther();
    const press = (name: string) => button(other, name).click();
    if (action !== "unlock") {
      await press("키 관리");
      await chooseKey(other);
      await expect(button(other, "first.txt")).toBeVisible();
    } else await expect(button(other, "암호화된 파일")).toBeVisible();
    if (action === "return") {
      await press("Archive");
      await expect(other.locator(".path button")).toHaveText([
        "내 저장소",
        "Archive",
      ]);
    }
    await rename();
    // Delay only the ordinary current response to keep the cache window open.
    await other.route("**/api/library?*", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      await route.fallback();
    });
    if (action === "return") await press("내 저장소");
    else {
      if (action === "lock") {
        await press("키 잠금");
        await expect(button(other, "암호화된 파일")).toBeVisible();
      }
      await press("키 관리");
      await chooseKey(other);
    }
    await expect(button(other, "second.txt")).toBeVisible();
    await expect(other.getByRole("alert")).toHaveCount(0);
    await press("second.txt");
    await press("즐겨찾기 추가");
    await expect(other.getByRole("dialog")).toHaveCount(0);
    await expect(other.getByRole("alert")).toHaveCount(0);
  });
}

test("oversized original offers desktop guidance without a save picker", async ({
  page,
}) => {
  const { server, original } = await fixture(page.context());
  server.file = {
    ...original,
    mode: "PLAIN",
    name: "large.mp4",
    mime: "video/mp4",
    size: 128 * 1024 * 1024 + 1,
    playback: crypto.randomUUID(),
  };
  await page.addInitScript(() =>
    Reflect.deleteProperty(window, "showSaveFilePicker"),
  );
  await page.goto(process.env.E2E_ORIGIN!);
  await button(page, "large.mp4").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/128 MiB 초과 원본/)).toBeVisible();
  await button(page, "다운로드").click();
  await expect(dialog.getByRole("alert")).toContainText("스트리밍 저장");
  // The manifest returns 404 and a second listing confirms retirement.
  let listed = false;
  await page.route("**/versions/*/playback", (route) => {
    const json = listed
      ? []
      : [{ id: server.file!.playback, height: 0, size: 1 }];
    listed = true;
    return route.fulfill({ json });
  });
  await button(page, "재생").click();
  await page.getByRole("combobox", { name: "화질" }).selectOption("auto");
  await expect(dialog.getByRole("alert")).toContainText("재생용 사본");
  await expect(dialog.getByText(/128 MiB 초과 원본/)).toBeVisible();
  await expect(button(page, "원본 다운로드")).toHaveCount(0);
});

test("prior search results are display-only after an unsuccessful refresh", async ({
  page,
}) => {
  const { click, server } = await uploaded(page);
  await page.getByLabel("검색 범위").selectOption("vault");
  await expect(page.locator("article .location")).toBeVisible();
  await page.route(
    /\/api\/search-index(?:\?since=.*)?$/,
    (route) => route.fulfill({ status: 503 }),
    { times: 1 },
  );
  await click("first.txt");
  await click("즐겨찾기 추가");
  await expect(page.getByRole("alert")).toContainText("이전 검색 결과");
  expect(server.favorites).toBe(1);
  await click("first.txt");
  await click("즐겨찾기 추가");
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
    "목록을 다시 확인",
  );
  expect(server.favorites).toBe(1);
});
