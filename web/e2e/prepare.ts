import { expect, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { disposableOrigin } from "./origin.ts";

export async function prepare(p: Page) {
  const user = "dir-" + randomBytes(4).toString("hex");
  const { unlock } = await prepareVault(p, user);
  return unlock;
}

export async function prepareVault(p: Page, user: string, signupName = user) {
  await p.goto(disposableOrigin());
  const click = (name: string) =>
    p.getByRole("button", { name, exact: true }).click();
  const pass = randomBytes(16).toString("hex");
  await click("회원가입");
  await p.fill("[name=username]", signupName);
  await p.fill("[name=password]", pass);
  await p.fill("[name=confirm]", pass);
  await click("가입하기");
  await expect(p.locator("[name=confirm]")).toHaveCount(0);
  await expect(p.locator("[name=username]")).toHaveValue(user);
  await p.fill("[name=password]", pass);
  await click("로그인");
  await p.click('[title="키 설정"]');
  const downloading = p.waitForEvent("download");
  await click("키 생성");
  const download = await downloading;
  const buffer = await readFile(await download.path());
  const name = download.suggestedFilename();
  const unlock = async () => {
    await p.locator("input[type=file]").setInputFiles({
      name,
      mimeType: "application/octet-stream",
      buffer,
    });
    await expect(p.locator('[title="키 잠금"]')).toBeVisible();
  };
  await unlock();
  return { click, buffer, unlock };
}
