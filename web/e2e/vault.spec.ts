import { verifyHistory } from "./history.ts";
import { test, expect, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

import { snapshotSchema, keySchema } from "../src/api/schemas.ts";
import { verifyPageSort, verifyVaultSearch } from "./search.ts";
test.use({ channel: "chrome" });
test("private vault, encrypted multi-part file and authenticated thumbnail", async ({
  page,
  request,
}) => {
  test.setTimeout(90000);
  const url = process.env.E2E_ORIGIN!;
  const password = process.env.ADMIN_PASSWORD!;
  if (!password || !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(url))
    throw Error("Use an isolated localhost server");
  const pass = randomBytes(16).toString("hex");
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  const login = async () => {
    await page.fill("[name=password]", password);
    await click("로그인");
    await expect(page.locator(".library")).toBeVisible();
  };
  await page.goto(url);
  await login();
  expect(
    snapshotSchema.parse(
      await (await page.request.get(url + "/api/library")).json(),
    ).keyCheck,
  ).toBeFalsy();
  await page.click('[title="키 관리"]');
  const keyPassword = page.locator("[role=dialog] input[type=password]");
  const chooser = page.locator("input[type=file]");
  const download = page.waitForEvent("download");
  await keyPassword.fill(pass);
  await click("키 생성");
  const key = {
    name: "test.key",
    mimeType: "application/octet-stream",
    buffer: await readFile(await (await download).path()),
  };
  const raw: unknown = JSON.parse(key.buffer.toString());
  expect(keySchema.parse(raw).format).toBe(2);
  expect(raw).not.toHaveProperty("secret");
  await keyPassword.fill("incorrect");
  await chooser.setInputFiles(key);
  await expect(page.getByRole("alert")).toContainText("비밀번호");
  await keyPassword.fill(pass);
  await chooser.setInputFiles(key);
  await expect(page.locator('[title="키 잠금"]')).toBeVisible();
  await click("업로드");
  const content = Buffer.alloc(4194320, 0x61);
  content.write("original content");
  const picture = await page.screenshot();
  let firstParts = 0;
  page.on("request", (r) => {
    if (r.method() === "PUT" && r.url().endsWith("/parts/0")) firstParts++;
  });
  await page.route("**/parts/1", (r) => r.abort());
  await chooser.setInputFiles({
    name: "secret.txt",
    mimeType: "text/plain",
    buffer: content,
  });
  await click("1개 업로드");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByText(/이어서 올릴 수 있습니다/)).toBeVisible();
  await page.unroute("**/parts/1");
  await page.reload();
  await page.click('[title="키 관리"]');
  await keyPassword.fill(pass);
  await chooser.setInputFiles(key);
  await expect(page.locator('[title="키 잠금"]')).toBeVisible();
  await click("업로드");
  await chooser.setInputFiles([
    { name: "secret.txt", mimeType: "text/plain", buffer: content },
    { name: "picture.png", mimeType: "image/png", buffer: picture },
  ]);
  await page.locator("select").last().selectOption("plain");
  await click("2개 업로드");
  await page.click('[title="격자 보기"]');
  await expect(page.locator(".tile img")).toHaveCount(1);
  expect(firstParts).toBe(2);
  await verifySelection(page, click);
  const src = await page.locator(".tile img").getAttribute("src");
  const api = snapshotSchema.parse(
    await (await page.request.get(url + "/api/library")).json(),
  );
  const original = api.files.find(
    (f: { mode: string }) => f.mode === "ENCRYPTED",
  );
  if (!original || !src) throw Error("Missing upload");
  expect(original.name).not.toContain("secret.txt");
  if (!process.env.E2E_CAPTURE) await verifyVaultSearch(page, api, original);
  for (const path of [src, "/api/versions/" + original.version + "/parts/0"]) {
    expect((await request.get(url + path)).status()).toBe(401);
    expect((await page.request.get(url + path)).status()).toBe(200);
  }
  await page.click("[title=로그아웃]");
  await expect(page.locator("[name=password]")).toBeVisible();
  expect((await page.request.get(url + src)).status()).toBe(401);
  await login();
  await expect(page.getByText("secret.txt")).toHaveCount(0);
  await click("picture.png");
  await click("미리보기");
  await expect(page.locator("[role=dialog] img")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.click('[title="키 관리"]');
  await keyPassword.fill(pass);
  await chooser.setInputFiles(key);
  await click("secret.txt");
  await click("미리보기");
  await expect(page.locator("pre")).toContainText("original content");
  await expect(page.getByText(/앞부분만 표시합니다/)).toBeVisible();
  if (process.env.E2E_VIDEO) {
    await verifyStreaming(page, process.env.E2E_VIDEO);
    await verifyVideoCover(page, process.env.E2E_VIDEO);
    await captureLegacy(page, url, pass, key.buffer);
    if (!process.env.E2E_CAPTURE) await verifyHistory(page, click, content);
  }
});
async function captureLegacy(
  page: Page,
  url: string,
  pass: string,
  key: Buffer,
) {
  if (process.env.E2E_CAPTURE) {
    const library = snapshotSchema.parse(
      await (await page.request.get(url + "/api/library")).json(),
    );
    await writeFile(
      process.env.E2E_CAPTURE,
      JSON.stringify({ library, pass, key: key.toString("base64") }),
      { mode: 0o600, flag: "wx" },
    );
  }
}
async function verifyVideoCover(page: Page, video: string) {
  const chooser = page.locator("input[type=file]");
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await page.keyboard.press("Escape");
  await click("업로드");
  await chooser.setInputFiles({
    name: "cover.mp4",
    mimeType: "video/mp4",
    buffer: await readFile(video),
  });
  await page.locator("select").last().selectOption("plain");
  await click("1개 업로드");
  await page.click('[title="격자 보기"]');
  const cover = page
    .locator(".card")
    .filter({ hasText: "cover.mp4" })
    .locator(".tile img");
  await expect(cover).toBeVisible();
  // The video fixture starts with two seconds of black.
  expect(
    await cover.evaluate(async (img: HTMLImageElement) => {
      await img.decode();
      const ctx = document.createElement("canvas").getContext("2d")!;
      ctx.drawImage(img, 0, 0, 32, 18);
      const pixels = ctx.getImageData(0, 0, 32, 18).data;
      return pixels.some((value, i) => i % 4 !== 3 && value > 100);
    }),
  ).toBe(true);
}
async function verifyStreaming(page: Page, video: string) {
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "업로드", exact: true }).click();
  await page.locator("input[type=file]").setInputFiles(video);
  await page.getByLabel(/MP4 재생용 사본/).check();
  await page.getByRole("button", { name: "1개 업로드" }).click();
  await page.getByText("video.mp4", { exact: true }).first().click();
  await expect(page.getByText("재생용 사본만 삭제")).toBeHidden();
  await page.getByRole("button", { name: "재생" }).click();
  const player = page.locator("video");
  await expect
    .poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeGreaterThan(0.1);
  const bar = page.getByRole("slider", { name: "재생 위치" });
  const width = await bar.evaluate((el) => el.clientWidth);
  const position = { x: width * 0.76, y: 12 };
  await bar.hover({ position });
  const frame = page.locator(".seek-preview canvas");
  await expect(frame).toBeVisible();
  await expect(page.locator(".seek-preview")).toContainText("00:09");
  const capture = () =>
    frame.evaluate((el: HTMLCanvasElement) => el.toDataURL());
  const first = await capture();
  await bar.hover({ position: { x: width * 0.43, y: 12 } });
  await expect.poll(capture).not.toBe(first);
  await expect
    .poll(() =>
      player.evaluate((v: HTMLVideoElement) => v.paused || v.currentTime >= 5),
    )
    .toBe(false);
  await bar.click({ position });
  await player.hover();
  await expect(frame).toHaveCount(0);
  await expect
    .poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeGreaterThan(9.1);
  if (process.env.E2E_CAPTURE) return;

  await page.keyboard.press("Escape");
  const openInfo = () =>
    page.getByText("video.mp4", { exact: true }).first().click();
  await openInfo();
  await page.getByText("더보기").click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "재생용 사본만 삭제" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await openInfo();
  await page.getByRole("button", { name: "재생" }).click();
  await expect(bar).toBeEnabled();
  await bar.hover({ position });
  await expect(frame).toBeVisible();
  await expect(page.locator(".seek-preview")).toContainText("00:09");
  expect(
    await player.evaluate(
      (v: HTMLVideoElement) => v.paused && v.currentTime === 0,
    ),
  ).toBe(true);
}

async function verifySelection(
  page: Page,
  click: (name: string) => Promise<void>,
) {
  await click("선택");
  await page.getByRole("checkbox", { name: "전체 선택" }).check();
  await expect(
    page.getByRole("button", { name: "2개 휴지통 이동" }),
  ).toBeEnabled();
  const search = page.getByPlaceholder("현재 폴더 검색");
  await search.fill("picture");
  await expect(
    page.getByRole("button", { name: "1개 휴지통 이동" }),
  ).toBeEnabled();
  await click("picture.png");
  await expect(
    page.getByRole("button", { name: "0개 휴지통 이동" }),
  ).toBeDisabled();
  await search.clear();
  await click("선택 해제");
}

test("cursor pages keep the last row searchable and the DOM bounded", async ({
  page,
}) => {
  const files = Array.from({ length: 405 }, (_, index) => ({
    id: crypto.randomUUID(),
    version: crypto.randomUUID(),
    folderId: null,
    revision: 0,
    name: "row-" + index + ".txt",
    size: index + 1,
    mime: "text/plain",
    mode: "PLAIN",
    modified: new Date(1800000000000 - index).toISOString(),
    trashed: null,
    thumbnail: false,
    favorite: false,
    playback: null,
  }));
  const vaultId = crypto.randomUUID();
  await page.route("**/api/session", (route) =>
    route.fulfill({ json: { username: "viewer", csrf: "mock" } }),
  );
  await page.route("**/api/directories", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route("**/api/library?*", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const start =
      files.findIndex((file) => file.id === params.get("after")) + 1;
    return route.fulfill({
      json: {
        vaultId,
        keyCheck: null,
        used: 0,
        limit: 100000,
        folders: [],
        files: files.slice(start, start + 200),
      },
    });
  });
  await page.goto(process.env.E2E_ORIGIN!);
  await expect(page.getByText("row-0.txt", { exact: true })).toBeVisible();
  for (const count of ["400개+", "405개"]) {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(page.getByText(count, { exact: true })).toBeVisible();
  }
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(page.getByText("row-404.txt", { exact: true })).toBeVisible();
  expect(await page.locator("article").count()).toBeLessThan(60);
  await verifyPageSort(page);
  await page.locator('[title="격자 보기"]').click();
  await page.getByPlaceholder("현재 폴더 검색").fill("row-404");
  await expect(page.locator(".card")).toHaveCount(1);
  await expect(page.locator(".card")).toContainText("row-404.txt");
});

test("retry commits each original once and keeps plain protection", async ({
  page,
}) => {
  const url = process.env.E2E_ORIGIN!;
  if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(url))
    throw Error("Use an isolated localhost server");
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await page.goto(url);
  await page.fill("[name=password]", process.env.ADMIN_PASSWORD!);
  await click("로그인");
  await click("업로드");
  const files = ["retry-A.txt", "retry-B.txt"].map((name) => ({
    name,
    mimeType: "text/plain",
    buffer: Buffer.from(name),
  }));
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
  await expect(page.locator(".upload-row").first()).toContainText("저장 완료");
  await expect(page.locator(".upload-row").last()).toContainText("실패");
  await expect(modes.first()).toBeDisabled();
  await expect(modes.last()).toHaveValue("plain");
  await expect(page.getByText(/이어서 올릴 수 있습니다/)).toHaveCount(0);
  await page.unroute("**/api/uploads");
  await click("1개 업로드");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const snapshot = snapshotSchema.parse(
    await (await page.request.get(url + "/api/library")).json(),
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
