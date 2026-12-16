import { decide } from "./decision.ts";
import { snapshotSchema } from "../src/api/schemas.ts";
import { expect, test, type Page } from "@playwright/test";
import { disposableOrigin } from "./origin.ts";
import { prepare } from "./prepare.ts";

test.use({ channel: "chrome", viewport: { width: 320, height: 640 } });

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const file = (name: string) => ({
  name,
  mimeType: "text/plain",
  buffer: Buffer.from("sample"),
});

test("recover a failed session and explain the signup byte limit at the field", async ({
  page,
}) => {
  await page.route(
    "**/api/session",
    (route) => route.fulfill({ status: 503 }),
    { times: 1 },
  );
  await page.goto(disposableOrigin());
  await button(page, "다시 연결").click();
  await button(page, "회원가입").click();
  await page.fill("[name=username]", "sample");
  await page.fill("[name=password]", "가".repeat(25));
  await page.fill("[name=confirm]", "가".repeat(25));
  await button(page, "가입하기").click();
  const password = page.locator("[name=password]");
  await expect(password).toBeFocused();
  await expect(password).toHaveAccessibleDescription(/72바이트/);
  await button(page, "비밀번호 표시").click();
  await expect(password).toHaveAttribute("type", "text");
  await button(page, "비밀번호 숨기기").click();
  await expect(password).toHaveAttribute("type", "password");
});

test("mobile navigation and trash folders keep their names and keyboard focus", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await prepare(page);
  const nav = page.getByRole("navigation", { name: "저장소 메뉴" });
  await expect(nav).toBeHidden();
  await button(page, "저장소 메뉴").click();
  await expect(nav).toBeVisible();
  expect(
    await nav
      .getByRole("button")
      .evaluateAll((nodes) =>
        nodes.every((el) => el.clientWidth >= el.scrollWidth),
      ),
  ).toBe(true);
  await button(page, "전체 파일").press("Escape");
  await expect(nav).toBeHidden();
  const open = button(page, "새 폴더");
  await open.press("Enter");
  const title = page.locator("[name=title]");
  await expect(title).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCSS("animation-name", "none");
  await title.press("Escape");
  await expect(open).toBeFocused();
  await open.press("Enter");
  await title.fill("  ");
  await title.press("Enter");
  await expect(title).toHaveJSProperty(
    "validationMessage",
    "공백 이외의 문자를 입력하세요.",
  );
  await title.fill("계약 문서");
  await title.press("Enter");
  await expect(button(page, "계약 문서")).toHaveAccessibleDescription("폴더");
  await expect(button(page, "폴더 관리")).toHaveAccessibleDescription(
    "계약 문서",
  );
  await button(page, "폴더 관리").click();
  await button(page, "폴더를 휴지통으로 이동").click();
  await decide(page);
  await button(page, "저장소 메뉴").click();
  await button(page, "휴지통").click();
  await expect(nav).toBeHidden();
  await expect(page.locator(".entry-count")).toContainText("폴더 1개");
  await button(page, "선택").click();
  const folder = page.locator(".dirs b");
  await expect(folder).toHaveText("계약 문서");
  expect(
    await folder.evaluate(
      (el) => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth,
    ),
  ).toBe(true);
  await expect(button(page, "폴더 복원")).toHaveAccessibleDescription(
    "계약 문서",
  );
  await page.getByRole("checkbox", { name: "계약 문서 폴더 선택" }).check();
  await expect(button(page, "영구 삭제")).toBeEnabled();
  await expect(
    page.locator(".selection-actions [title=복원]"),
  ).toHaveAccessibleDescription(/각 항목 오른쪽/);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
});

test("invalid filters leave folders and files visible until a valid filter applies", async ({
  page,
}) => {
  await prepare(page);
  await button(page, "새 폴더").click();
  await page.fill("[name=title]", "자료");
  await button(page, "만들기").click();
  const folder = button(page, "자료");
  await expect(folder).toBeVisible();
  await button(page, "업로드").click();
  await page.locator("input[type=file]").setInputFiles(file("notes.txt"));
  await button(page, "1개 업로드").click();
  const note = button(page, "notes.txt");
  await expect(note).toBeVisible();
  const toggle = button(page, "정렬 및 필터");
  await toggle.click();
  const min = page.getByLabel("최소 크기 (B)");
  await min.fill("100");
  await page.getByLabel("최대 크기 (B)").fill("20");
  await expect(min).toHaveAccessibleDescription(/최소 크기 이상/);
  await min.press("Escape");
  await expect(toggle).toBeFocused();
  await expect(folder).toBeVisible();
  await expect(note).toBeVisible();
  await expect(toggle).toHaveAttribute("data-applied", "false");
  await toggle.click();
  await button(page, "필터 초기화").click();
  await min.fill("-1");
  await expect(min).toHaveAccessibleDescription(/정수/);
  await expect(folder).toBeVisible();
  await page.getByLabel("수정 시작일").fill("2099-01-02");
  await page.getByLabel("수정 종료일").fill("2099-01-01");
  await expect(page.getByLabel("수정 종료일")).toHaveAccessibleDescription(
    /시작일/,
  );
  await expect(page.locator(".entry-count")).toHaveText("폴더 1개 · 파일 1개");
  await page.getByRole("combobox", { name: "유형" }).selectOption("document");
  await expect(folder).toBeHidden();
  await expect(note).toBeVisible();
  await expect(toggle).toHaveAttribute("data-applied", "true");
  await min.fill("10");
  await expect(
    page.getByText("필터 조건에 맞는 파일이 없습니다."),
  ).toBeVisible();
  await button(page, "필터 초기화").click();
  await expect(page.locator(".filter-error")).toHaveCount(0);
  await toggle.click();
  await expect(folder).toBeVisible();
  await expect(note).toBeVisible();
});

test("adding and removing files preserves other protection choices", async ({
  page,
}) => {
  await prepare(page);
  await button(page, "업로드").click();
  await page
    .locator("input[type=file]")
    .setInputFiles([file("notes.txt"), file("other.txt")]);
  const mode = page.getByLabel("notes.txt 보호 방식");
  const chooser = page.waitForEvent("filechooser");
  await button(page, "파일 추가").click();
  const picker = await chooser;
  await mode.selectOption("plain");
  await button(page, "other.txt 목록에서 제외").click();
  const added = "매우 긴 파일명이라도 끝까지 확장자가 보여야 하는 문서.txt";
  await picker.setFiles(file(added));
  await expect(button(page, "2개 업로드")).toBeEnabled();
  await expect(page.getByLabel("other.txt 보호 방식")).toHaveCount(0);
  await expect(mode).toHaveValue("plain");
  await expect(page.getByLabel(added + " 보호 방식")).toHaveValue("secure");
  await expect(page.locator(".upload-total")).toContainText("12 B");
  await button(page, "2개 업로드").click();
  await expect(page.locator(".filename")).toHaveCount(2);
  await expect(button(page, "other.txt")).toHaveCount(0);
  const row = page.getByRole("article").filter({ has: button(page, added) });
  await expect(
    row.getByRole("button", { name: "다운로드" }),
  ).toHaveAccessibleDescription(added);
  await expect(button(page, "notes.txt")).toHaveAccessibleDescription("문서");
  const filename = button(page, added).locator("b");
  await expect(filename).toHaveText(added);
  await expect(filename.locator(".truncate")).toHaveText(added.slice(0, -4));
  expect(
    await filename.evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  await button(page, "notes.txt").press("Enter");
  await button(page, "미리보기").click();
  const edit = button(page, "편집");
  await expect(edit).toBeVisible();
  expect(await edit.evaluate((el) => el.clientWidth)).toBeLessThanOrEqual(48);
  await page.keyboard.press("Escape");
  await expect(button(page, "notes.txt")).toBeFocused();
  await page.keyboard.press("/");
  const search = page.getByRole("textbox", { name: "현재 폴더 검색" });
  await expect(search).toBeFocused();
  await search.fill("unmatched");
  await expect(page.getByText("검색 결과가 없습니다.")).toBeVisible();
  await button(page, "검색어 지우기").click();
  await expect(search).toBeFocused();
  await search.fill("unmatched");
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await expect(page.locator(".filename")).toHaveCount(2);
});

test("retry commits each original once and keeps plain protection", async ({
  page,
}) => {
  await prepare(page);
  const click = (name: string) => button(page, name).click();
  await click("키 잠금");
  await click("업로드");
  const files = ["retry-A.txt", "retry-B.txt"].map(file);
  await page.locator("input[type=file]").setInputFiles(files);
  const modes = page.locator(".upload-row select");
  await modes.first().selectOption("plain");
  await modes.last().selectOption("plain");
  await page.route("**/api/uploads", (route) =>
    route.request().postData()?.includes("retry-B.txt")
      ? route.abort()
      : route.continue(),
  );
  await click("2개 업로드");
  const results = page.locator(".upload-report li");
  await expect(results).toContainText([
    /retry-A.txt.*저장 완료.*비암호화/,
    /retry-B.txt.*실패.*비암호화/,
  ]);
  await expect(modes).toHaveCount(0);
  expect(
    await page
      .locator(".upload-status")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  await expect(page.getByText(/이어서 전송됩니다/)).toHaveCount(0);
  await page.unroute("**/api/uploads");
  await click("1개 다시 업로드");
  await expect(page.getByLabel("업로드 진행률")).toBeHidden();
  const snapshot = snapshotSchema.parse(
    await (await page.request.get(disposableOrigin() + "/api/library")).json(),
  );
  expect(
    snapshot.files
      .filter((f) => f.mode === "PLAIN" && f.name.startsWith("retry-"))
      .map((f) => f.name)
      .toSorted(),
  ).toEqual(files.map((f) => f.name));
  await page.getByPlaceholder("현재 폴더 검색").fill("hidden");
  await click("업로드");
  await page.locator("input[type=file]").setInputFiles(files);
  await expect(page.getByText("동일 이름 · 새 파일로 추가")).toBeVisible();
});

test("returning to a tab shows an in-place indicator until its folder is verified", async ({
  page,
}) => {
  await prepare(page);
  const progress = page.getByRole("progressbar", { name: "파일 목록 확인 중" });
  await expect(progress).toHaveCount(0);
  const search = page.getByRole("textbox", { name: "현재 폴더 검색" });
  const before = await search.boundingBox();
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    "**/api/library*",
    async (route) => {
      await hold;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    await page.evaluate(() =>
      window.dispatchEvent(new Event("visibilitychange")),
    );
    await expect(progress).toBeVisible();
    expect(await search.boundingBox()).toEqual(before);
  } finally {
    release();
  }
  await expect(progress).toHaveCount(0);
});
