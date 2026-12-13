import { expect, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
const origin = process.env.E2E_ORIGIN!;
const click = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true }).click();

export async function prepare(p: Page) {
  if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin))
    throw Error("Use disposable localhost");
  await p.goto(origin);
  const user = "dir-" + randomBytes(4).toString("hex");
  const pass = randomBytes(16).toString("hex");
  await click(p, "회원가입");
  await p.fill("[name=username]", user);
  await p.fill("[name=password]", pass);
  await p.fill("[name=confirm]", pass);
  await click(p, "가입하기");
  await expect(p.locator("[name=confirm]")).toHaveCount(0);
  await expect(p.locator("[name=username]")).toHaveValue(user);
  await p.fill("[name=password]", pass);
  await click(p, "로그인");
  await p.click('[title="키 관리"]');
  const download = p.waitForEvent("download");
  await click(p, "키 생성");
  const buffer = await readFile(await (await download).path());
  const unlock = async () => {
    await p.locator("input[type=file]").setInputFiles({
      name: "folder.key",
      mimeType: "application/octet-stream",
      buffer,
    });
    await expect(p.locator('[title="키 잠금"]')).toBeVisible();
  };
  await unlock();
  return unlock;
}
