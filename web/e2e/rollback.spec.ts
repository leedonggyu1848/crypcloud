import { test, expect, type Page, type BrowserContext } from "@playwright/test";
import { z } from "zod";
import type { Item } from "../src/api/schemas.ts";

test.use({ channel: "chrome" });

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

async function fixture(context: BrowserContext) {
  const vaultId = crypto.randomUUID();
  const accountId = crypto.randomUUID();
  const id = crypto.randomUUID();
  const version = crypto.randomUUID();
  let keyCheck: string | null = null;
  const server: { file?: Item; favorites: number } = { favorites: 0 };
  let uploadName: string | null | undefined;

  const rows = () => (server.file ? [server.file] : []);
  const original: Item = {
    id,
    version,
    mode: "ENCRYPTED",
    revision: 1,
    metadataId: crypto.randomUUID(),
    metadataRevision: 1,
    name: "",
    folderId: null,
    modified: new Date().toISOString(),
    size: 0,
    mime: "text/plain",
    trashed: null,
    playback: null,
    thumbnail: false,
    favorite: false,
  };
  // Every API call stays in the fixture. The app's worker produces the key,
  // encrypted upload name and rename with the normal UI.
  await context.route(/^http:\/\/[^/]+\/api\//, (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const ok = () => route.fulfill({ status: 204 });
    if (path === "/api/session")
      return route.fulfill({
        json: { username: "viewer", accountId, csrf: "mock" },
      });
    if (path === "/api/directories") return route.fulfill({ json: [] });
    if (path === "/api/library")
      return route.fulfill({
        json: {
          vaultId,
          keyCheck,
          folders: [],
          files: rows(),
          used: 0,
          limit: 100,
        },
      });
    if (path === "/api/key-check") {
      keyCheck = z
        .object({ value: z.string() })
        .parse(request.postDataJSON()).value;
      return ok();
    }
    if (path === "/api/uploads") {
      uploadName = z
        .object({ name: z.string().nullish() })
        .parse(request.postDataJSON()).name;
      return route.fulfill({ json: { id: version, entryId: id } });
    }
    if (path.endsWith("/commit")) {
      const { encryptedName } = z
        .object({ encryptedName: z.string().optional() })
        .parse(request.postDataJSON());
      original.name = encryptedName ?? uploadName!;
      server.file = original;
      return ok();
    }
    if (path === "/api/files/" + id) {
      const { name } = z
        .object({ name: z.string() })
        .parse(request.postDataJSON());
      server.file = {
        ...original,
        name,
        revision: 2,
        metadataId: crypto.randomUUID(),
        metadataRevision: 2,
      };
      return ok();
    }
    if (path.endsWith("/favorite")) {
      server.favorites++;
      return ok();
    }
    if (path.endsWith("/versions"))
      return route.fulfill({
        json: [
          {
            id: version,
            mode: "ENCRYPTED",
            size: 0,
            replaced: original.modified,
            expires: original.modified,
          },
        ],
      });
    if (path.endsWith("/restore")) {
      server.file = {
        ...server.file!,
        version,
        revision: server.file!.revision + 1,
      };
      return ok();
    }
    return route.fulfill({ status: 404 });
  });
  return { server, original, version };
}

test("verified display survives forward changes and restore, blocks stale tabs and invalid names", async ({
  context,
  page,
}) => {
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
  const other = await context.newPage();
  await other.goto(origin);
  await button(other, "암호화된 파일").click();
  await click("first.txt");
  await click("이름 및 위치 편집");
  await page.fill("[name=title]", "second.txt");
  await click("저장");
  await expect(button(page, "second.txt")).toBeVisible();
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
  const restored = server.file;
  await click("키 잠금");
  await expect(button(page, "암호화된 파일")).toBeVisible();
  server.file = original;
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("변경을 중지");
  await expect(page.locator(".filename")).toHaveCount(0);
  server.file = {
    ...restored,
    revision: 5,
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
  await click("즐겨찾기 추가");
  await expect(page.locator(".workspace")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await expect(page.getByRole("alert")).toContainText("파일명 인증 실패");
  expect(server.favorites).toBe(0);
  server.file = restored;
  await page.reload();
  await click("키 관리");
  await chooseKey(page);
  await expect(button(page, "second.txt")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});
