import { holdRequest } from "./holdRequest.ts";
import { accountAction } from "./workspace.ts";
import { expect, test, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { disposableOrigin } from "./origin.ts";
import { z } from "zod";
import { keySchema } from "../src/api/schemas.ts";
import { prepareVault } from "./prepare.ts";

test.use({ channel: "chrome" });
const press = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).click();
const useSaved = "기억한 키 파일 열기";
const remember = "이 브라우저에 키 위치 기억";
async function saveLocation(page: Page) {
  await page.getByLabel(remember).check();
  await press(page, "키 선택 및 위치 기억");
}
async function manage(page: Page) {
  await page.getByText("다른 키 및 위치 관리").click();
}
const password = (page: Page) =>
  page.locator("[role=dialog] input[type=password]");

// Substitute only the native picker. Chromium clones real file handles in
// IndexedDB and rereads their contents after navigation and across tabs.
async function choose(page: Page, filename: string, contents: string) {
  await page.evaluate(
    async ({ name, text }) => {
      const root = await navigator.storage.getDirectory();
      const handle = await root.getFileHandle(name, { create: true });
      const writer = await handle.createWritable();
      await writer.write(text);
      await writer.close();
      Object.defineProperty(window, "showOpenFilePicker", {
        configurable: true,
        value: () => Promise.resolve([handle]),
      });
    },
    { name: filename, text: contents },
  );
}

function locations(page: Page) {
  return page.evaluate(
    () =>
      new Promise<unknown[]>((resolve, reject) => {
        const open = indexedDB.open("crypcloud-key-locations");
        open.addEventListener("error", () => reject(open.error));
        open.addEventListener("success", () => {
          const db = open.result;
          const store = db.transaction("locations").objectStore("locations");
          const keys = store.getAllKeys();
          const values = store.getAll();
          values.addEventListener("success", () => {
            resolve(
              values.result.map((value: unknown, i: number) => ({
                key: keys.result[i],
                handle:
                  value instanceof FileSystemFileHandle ? value.name : null,
              })),
            );
          });
          db.close();
        });
      }),
  );
}

async function register(page: Page) {
  const user = "loc-" + randomBytes(5).toString("hex");
  const pass = randomBytes(16).toString("hex");
  await page.goto(disposableOrigin());
  await press(page, "회원가입");
  await page.fill("[name=username]", user);
  await page.fill("[name=password]", pass);
  await page.fill("[name=confirm]", pass);
  await press(page, "가입하기");
  await expect(page.locator("[name=confirm]")).toHaveCount(0);
  async function login(setup = false) {
    await page.fill("[name=username]", user);
    await page.fill("[name=password]", pass);
    await press(page, "로그인");
    await page.getByTitle(setup ? "키 설정" : "키 잠금 해제").click();
  }
  await login(true);
  return login;
}

test("key registration closes the dialog without flashing progress during refresh", async ({
  page,
}) => {
  await register(page);
  await expect(page.getByRole("dialog", { name: "키 설정" })).toBeVisible();
  const download = page.waitForEvent("download");
  await press(page, "키 생성");
  const path = await (await download).path();
  const refresh = holdRequest(page, "**/api/library*");
  await page.locator("input[type=file]").setInputFiles(path);
  const release = await refresh;
  try {
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByLabel("작업 진행률")).toHaveCount(0);
  } finally {
    release();
  }
  await press(page, "키 잠금");
  await press(page, "키 잠금 해제");
  await expect(
    page.getByRole("dialog", { name: "키 잠금 해제" }),
  ).toBeVisible();
});

async function prepareRememberedKey(page: Page) {
  const vault = await prepareVault(
    page,
    "loc-" + randomBytes(5).toString("hex"),
  );
  await page.getByTitle("키 잠금", { exact: true }).click();
  await page.getByTitle("키 잠금 해제").click();
  await choose(page, "file.key", vault.buffer.toString());
  await saveLocation(page);
  await expect(page.getByTitle("키 잠금", { exact: true })).toBeVisible();
  return vault;
}

test("a slow key location lookup allows one-time selection and still restores the saved key", async ({
  page,
}) => {
  await prepareRememberedKey(page);
  await page.getByTitle("키 잠금", { exact: true }).click();
  await page.clock.install();
  await page.evaluate(() => {
    const open = indexedDB.open.bind(indexedDB);
    indexedDB.open = (name, version) => {
      const request = open(name, version);
      if (name !== "crypcloud-key-locations") return request;
      indexedDB.open = open;
      request.addEventListener(
        "success",
        (event) => {
          event.stopImmediatePropagation();
          setTimeout(() => request.dispatchEvent(new Event("success")), 4000);
        },
        { once: true },
      );
      return request;
    };
  });
  await page.getByTitle("키 잠금 해제").click();
  await expect(page.getByLabel("키 위치 확인 중")).toBeVisible();
  await page.clock.fastForward(3100);
  await expect(page.getByText("키 파일 선택", { exact: true })).toBeVisible();
  await page.getByLabel(remember).check();
  await page.clock.fastForward(1100);
  await expect(page.getByRole("button", { name: useSaved })).toBeVisible();
  await expect(page.getByLabel(remember)).toBeVisible();
  await expect(page.getByLabel(remember)).toBeChecked();
  await press(page, useSaved);
  await expect(page.getByTitle("키 잠금", { exact: true })).toBeVisible();
});

test("remember only the verified file location and ask again for the key password", async ({
  page,
  context,
}) => {
  test.setTimeout(60000);
  const login = await register(page);
  const pass = randomBytes(15).toString("hex");
  await password(page).fill(pass);
  const download = page.waitForEvent("download");
  await press(page, "키 생성");
  const text = await readFile(await (await download).path(), "utf8");
  await choose(page, "first.key", text);
  await password(page).fill(pass);
  await saveLocation(page);
  await expect(page.getByTitle("키 잠금", { exact: true })).toBeVisible();
  const { vault } = keySchema.parse(JSON.parse(text));
  const { accountId } = z
    .object({ accountId: z.string() })
    .parse(
      await (
        await page.request.get(disposableOrigin() + "/api/session")
      ).json(),
    );
  const key = [accountId, vault];
  expect(await locations(page)).toEqual([{ key, handle: "first.key" }]);
  await press(page, "새 폴더");
  await page.fill("[name=title]", "private-name");
  await page.check("[name=protect]");
  await press(page, "만들기");
  await expect(page.locator(".dirs")).toContainText("private-name");
  await accountAction(page, "로그아웃");
  await login();
  await expect(password(page)).toHaveValue("");
  await press(page, useSaved);
  await expect(page.getByRole("alert")).toContainText("비밀번호");
  await password(page).fill(pass);
  await press(page, useSaved);
  await expect(page.getByTitle("키 잠금", { exact: true })).toBeVisible();

  await expect(page.locator(".dirs")).toContainText("private-name");
  const tab = await context.newPage();
  await tab.goto(disposableOrigin());
  await tab.getByTitle("키 잠금 해제").click();
  await password(tab).fill(pass);
  await choose(
    tab,
    "bad.key",
    JSON.stringify({
      format: 1,
      vault,
      secret: randomBytes(32).toString("base64"),
    }),
  );
  await manage(tab);
  await tab.getByLabel(remember).check();
  await press(tab, "키 위치 변경");
  await expect(tab.getByRole("alert")).toContainText("키를 확인할 수 없습니다");
  expect(await locations(tab)).toEqual([{ key, handle: "first.key" }]);
  await page.getByTitle("키 잠금", { exact: true }).click();
  await page.getByTitle("키 잠금 해제").click();
  await manage(page);
  await page.getByLabel(remember).check();
  await choose(tab, "second.key", text);
  await press(tab, "키 위치 변경");
  await expect(tab.getByTitle("키 잠금", { exact: true })).toBeVisible();
  expect(await locations(tab)).toEqual([{ key, handle: "second.key" }]);
  await tab.reload();
  await tab.getByTitle("키 잠금 해제").click();
  await manage(tab);
  await expect(page.getByLabel(remember)).toBeVisible();
  await expect(page.getByLabel(remember)).toBeChecked();
  await password(page).fill(pass);
  await press(page, useSaved);
  await expect(page.getByTitle("키 잠금", { exact: true })).toBeVisible();
  await press(tab, "위치 기억 해제");
  await expect(page.getByTitle("키 잠금 해제")).toBeVisible();
  await expect(page.locator(".dirs")).not.toContainText("private-name");
  await expect(tab.getByRole("button", { name: useSaved })).toHaveCount(0);
  expect(await locations(tab)).toEqual([]);
});

test("a changed key at the remembered location fails keyCheck and falls back to one-time selection", async ({
  page,
}) => {
  const { buffer, unlock } = await prepareRememberedKey(page);
  await page.reload();
  await page.getByTitle("키 잠금 해제").click();
  await choose(
    page,
    "file.key",
    JSON.stringify({
      ...keySchema.parse(JSON.parse(buffer.toString())),
      secret: randomBytes(32).toString("base64"),
    }),
  );
  await press(page, useSaved);
  await expect(page.getByRole("alert")).toContainText(
    "키를 확인할 수 없습니다",
  );
  expect(await locations(page)).toEqual([]);
  await page.addInitScript(() =>
    Reflect.deleteProperty(window, "showOpenFilePicker"),
  );
  await page.reload();
  await page.getByTitle("키 잠금 해제").click();
  await expect(page.getByLabel(remember)).toHaveCount(0);
  await unlock();
});

test("forgetting a key location in another tab locks the vault without discarding a plain draft", async ({
  page,
  context,
}) => {
  await prepareRememberedKey(page);
  await press(page, "업로드");
  await page.locator("input[type=file]").setInputFiles({
    name: "note.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("original"),
  });
  await page.getByLabel("note.txt 암호화 여부").selectOption("plain");
  await press(page, "1개 업로드");
  await press(page, "note.txt");
  await press(page, "미리보기");
  await press(page, "편집");
  await page.getByLabel("파일 내용").press("End");
  await page.keyboard.insertText(" unsaved");
  await expect(page.getByLabel("파일 내용")).toContainText("original unsaved");

  const tab = await context.newPage();
  await tab.goto(disposableOrigin());
  await tab.getByTitle("키 잠금 해제").click();
  await manage(tab);
  await press(tab, "위치 기억 해제");
  await expect(page.getByTitle("키 잠금 해제")).toBeVisible();
  await expect(page.getByLabel("파일 내용")).toContainText("original unsaved");
  await expect(page.locator(".filename")).toHaveText("note.txt");
  await press(page, "저장");
  await expect(page.getByRole("dialog")).toBeHidden();
  await press(page, "note.txt");
  await press(page, "미리보기");
  await expect(page.getByRole("dialog")).toContainText("original unsaved");
});
