import { verifyMoves } from "./move.ts";
import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { snapshotSchema } from "../src/api/schemas.ts";
test.use({ channel: "chrome" });
const origin = process.env.E2E_ORIGIN!;
test.beforeEach(() => {
  if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin))
    throw Error("Use disposable localhost");
});
const password = randomBytes(16).toString("hex");
const click = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true }).click();
async function login(p: Page, name: string) {
  await p.fill("[name=username]", name);
  await p.fill(
    "[name=password]",
    name === "admin" ? process.env.ADMIN_PASSWORD! : password,
  );
  await click(p, "로그인");
  await expect(p.locator(".library")).toBeVisible();
}
async function register(p: Page, name: string) {
  await click(p, "회원가입");
  await p.fill("[name=username]", name.toUpperCase());
  await p.fill("[name=password]", password);
  await p.fill("[name=confirm]", password);
  const created = p.waitForResponse(
    (r) =>
      r.url() === origin + "/api/signup" && r.request().method() === "POST",
  );
  await click(p, "가입하기");
  expect((await created).status()).toBe(201);
  await expect(p.locator("[name=username]")).toHaveValue(name);
}
async function signup(p: Page, name: string) {
  await register(p, name);
  await login(p, name);
  await expect(p.locator('[title="관리 콘솔"]')).toHaveCount(0);
}
async function encrypted(p: Page) {
  await p.click('[title="키 관리"]');
  const pass = p.locator("[role=dialog] input[type=password]");
  await pass.fill(password);
  const download = p.waitForEvent("download");
  await click(p, "키 생성");
  const chooser = p.locator("input[type=file]");
  const buffer = await readFile(await (await download).path());
  await pass.fill(password);
  await chooser.setInputFiles({
    name: "test.key",
    mimeType: "application/octet-stream",
    buffer,
  });
  await expect(p.locator('[title="키 잠금"]')).toBeVisible();
  await click(p, "업로드");
  await chooser.setInputFiles({
    name: "member.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("private data"),
  });
  await p.route(
    "**/parts/0",
    async (route) => {
      await p.evaluate(() => {
        location.hash = "admin";
      });
      await p.waitForFunction(() => !location.hash);
      await route.continue();
    },
    { times: 1 },
  );
  await click(p, "1개 업로드");
  await expect(
    p.getByText("member.txt", { exact: true }).first(),
  ).toBeVisible();
  const library = snapshotSchema.parse(
    await (await p.request.get(origin + "/api/library")).json(),
  );
  expect(library.files[0]!.mode).toBe("ENCRYPTED");
  return origin + "/api/versions/" + library.files[0]!.version + "/parts/0";
}
test("signup, isolation, suspension and usage", async ({ page, browser }) => {
  test.setTimeout(60000);
  const name = "user-" + randomBytes(4).toString("hex");
  await page.goto(origin);
  await signup(page, name);
  const part = await encrypted(page);
  const device = await browser.newPage();
  await device.goto(origin);
  await login(device, name);
  const tab = await page.context().newPage();
  await tab.goto(origin + "/#admin");
  await expect(tab.getByText(/관리 권한이 없습니다/)).toBeVisible();
  expect((await tab.request.get(origin + "/api/admin/accounts")).status()).toBe(
    403,
  );
  const checkpoint = await page.evaluate(async () => {
    const session = await fetch("/api/session");
    const account: unknown = await session.json();
    if (
      !account ||
      typeof account !== "object" ||
      !("accountId" in account) ||
      typeof account.accountId !== "string"
    )
      throw Error("Missing account");
    const key = "crypcloud:pending:v3:" + account.accountId + ":vault:test";
    localStorage.setItem(key, "test");
    localStorage.setItem("crypcloud:pending:v3:other:vault:test", "keep");
    return key;
  });
  await page.click("[title=로그아웃]");
  await expect(tab.locator("[name=password]")).toBeVisible();
  expect(
    await tab.evaluate(
      (key) => [
        localStorage.getItem(key),
        localStorage.getItem("crypcloud:pending:v3:other:vault:test"),
      ],
      checkpoint,
    ),
  ).toEqual([null, "keep"]);
  await tab.close();
  await signup(page, name + "b");
  expect((await page.request.get(part)).status()).toBe(404);
  await expect(page.getByText("member.txt")).toHaveCount(0);
  await page.click("[title=로그아웃]");
  await login(page, "admin");
  expect((await page.request.get(part)).status()).toBe(404);
  await page.click('[title="관리 콘솔"]');
  await expect(page.locator("dl")).toBeVisible();
  await page.setViewportSize({ width: 375, height: 800 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(375);
  await page.getByRole("button", { name: "최근 30일" }).press("Enter");
  await page.getByLabel("아이디 검색").fill(name);
  const from = await page.getByLabel("시작일").inputValue();
  const to = await page.getByLabel("종료일").inputValue();
  expect(Date.parse(to) - Date.parse(from)).toBe(29 * 86400000);
  const detail = page.waitForResponse((r) =>
    /\/api\/admin\/accounts\/[^/]+\/usage\?/.test(r.url()),
  );
  await click(page, name);
  const params = new URL((await detail).url()).searchParams;
  expect([params.get("from"), params.get("to")]).toEqual([from, to]);
  await expect(page.locator("table tbody tr")).toHaveCount(30);
  await expect(page.locator("dd").nth(6)).toHaveText("1건");
  page.on("dialog", (dialog) => dialog.accept());
  await page.route("**/api/admin/accounts/*", async (route) => {
    if (route.request().method() === "PATCH")
      await route.fulfill({ status: 409 });
    else await route.continue();
  });
  await page.getByLabel("조치 사유").fill("test");
  await click(page, "정지");
  await expect(page.locator("output")).toContainText("변경하지 못했습니다");
  await page.unroute("**/api/admin/accounts/*");
  await page.getByLabel("조치 사유").fill("test");
  await click(page, "정지");
  await expect(page.getByText("재활성화", { exact: true })).toBeVisible();
  expect((await device.request.get(part)).status()).toBe(401);
  await page.getByLabel("조치 사유").fill("test");
  await click(page, "재활성화");
  await expect(page.getByText("정지", { exact: true })).toBeVisible();
  await device.goto(origin);
  await login(device, name);
  expect((await device.request.get(part)).status()).toBe(200);
  await device.close();
  await click(page, "관리 이력");
  // Other accounts can write to the shared audit log at the same time.
  await expect(
    page.getByText("admin → " + name + " · UPDATE · OK", { exact: true }),
  ).toHaveCount(2);
});

test("two tabs opening together can both register with the shared anonymous session", async ({
  page,
  context,
}) => {
  const tabs = [page, await context.newPage()];
  const opened = await Promise.all(
    tabs.map(async (tab) => {
      const session = tab.waitForResponse(
        (r) => r.url() === origin + "/api/session",
      );
      await tab.goto(origin);
      await expect(tab.getByRole("button", { name: "회원가입" })).toBeEnabled();
      const response = await session;
      return Boolean(await response.headerValue("set-cookie"));
    }),
  );
  expect(opened.filter(Boolean)).toHaveLength(1);
  for (const tab of tabs)
    await register(tab, "tab-" + randomBytes(6).toString("hex"));
});

test("without Web Locks registration refreshes the token before submitting", async ({
  page,
  context,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "locks", { value: undefined }),
  );
  await page.goto(origin);
  await expect(page.getByRole("button", { name: "회원가입" })).toBeEnabled();
  await context.clearCookies();
  await register(page, "fallback-" + randomBytes(6).toString("hex"));
});

test("purge a selection and empty filtered trash", async ({ page }) => {
  await page.goto(origin);
  await signup(page, "trash-" + randomBytes(5).toString("hex"));
  const press = (name: string) => click(page, name);
  await press("새 폴더");
  await page.fill("[name=title]", "Reports");
  await press("만들기");
  await press("폴더 관리");
  page.once("dialog", (d) => d.accept());
  await press("폴더를 휴지통으로 이동");
  await press("업로드");
  await page.locator("input[type=file]").setInputFiles(
    ["a.txt", "b.txt", "z.txt"].map((name) => ({
      name,
      mimeType: "text/plain",
      buffer: Buffer.from(name),
    })),
  );
  for (const select of await page.locator(".upload-row select").all())
    await select.selectOption("plain");
  await press("3개 업로드");
  const scope = page.getByLabel("검색 범위");
  const failIndex = () =>
    page.route("**/api/library", (r) => r.fulfill({ status: 503 }), {
      times: 1,
    });
  await failIndex();
  await scope.selectOption("vault");
  const failed = page.getByRole("alert");
  await expect(failed).toContainText("준비하지 못했습니다");
  await expect(page.locator("article")).toHaveCount(0);
  await scope.selectOption("folder");
  await expect(failed).toHaveCount(0);
  await expect(page.locator("article")).toHaveCount(3);
  await failIndex();
  await scope.selectOption("vault");
  await expect(page.getByRole("alert")).toContainText("준비하지 못했습니다");
  await page.getByLabel("정렬 기준").selectOption("name");
  await expect(page.locator("article")).toHaveCount(0);
  await press("다시 시도");
  await expect(page.locator("article .location")).toHaveCount(3);
  await expect(page.getByText("Reports")).toHaveCount(0);
  await failIndex();
  await press("선택");
  await page.getByLabel("전체 선택").check();
  page.once("dialog", (d) => d.accept());
  await press("3개 휴지통 이동");
  await expect(page.getByRole("alert")).toContainText("이전 검색 결과");
  await expect(page.locator(".filename").first()).toHaveText("z.txt");
  await page.getByText("내림차순 ↓").click();
  await expect(page.locator(".filename").first()).toHaveText("a.txt");
  await expect(page.locator("article")).toHaveCount(3);
  await press("다시 시도");
  await expect(page.locator("article")).toHaveCount(0);
  await press("휴지통");
  await expect(scope).toHaveCount(0);
  await press("선택");
  await page.getByLabel("폴더 선택").check();
  await press("a.txt");
  page.once("dialog", async (d) => {
    expect(d.message()).toContain("파일 1개, 폴더 1개");
    expect(d.message()).toContain("복구할 수 없습니다");
    await d.dismiss();
  });
  await press("영구 삭제");
  await expect(page.locator("article")).toHaveCount(3);
  page.once("dialog", (d) => d.accept());
  await press("영구 삭제");
  await expect(page.locator("article")).toHaveCount(2);
  await expect(page.getByText("Reports")).toHaveCount(0);
  await page.getByPlaceholder("휴지통 검색").fill("z.txt");
  await expect(page.locator("article")).toHaveCount(1);
  page.once("dialog", async (d) => {
    expect(d.message()).toContain("숨겨진 항목");
    expect(d.message()).toContain("파일 2개");
    await d.accept();
  });
  await press("휴지통 비우기");
  await expect(page.locator(".capacity strong")).toHaveText("0 B");
  await page.getByPlaceholder("휴지통 검색").clear();
  await expect(page.getByText("휴지통이 비어 있습니다.")).toBeVisible();
});

test("batch move rechecks files and nested destinations, retaining failures", async ({
  page,
}) => {
  await page.goto(origin);
  await signup(page, "move-" + randomBytes(5).toString("hex"));
  await verifyMoves(page, origin);
});
