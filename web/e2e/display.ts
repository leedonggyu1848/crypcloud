import { expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { snapshotSchema, type Item } from "../src/api/schemas.ts";

export async function verifyRename(page: Page, initial: Item) {
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  const rename = async (from: string, to: string) => {
    await click(from);
    await page.click('[title="이름 및 위치 편집"]');
    await page.fill("[name=title]", to);
    await click("저장");
    await expect(
      page.getByRole("button", { name: to, exact: true }),
    ).toBeVisible();
    const snapshot = snapshotSchema.parse(
      await (
        await page.request.get(process.env.E2E_ORIGIN + "/api/library")
      ).json(),
    );
    return snapshot.files.find((f) => f.id === initial.id)!;
  };
  // Hold a real pre-rename selection in a locked tab sharing IndexedDB.
  // The guard must stop it locally before the API can return a conflict.
  const other = await page.context().newPage();
  const writes: string[] = [];
  other.on("request", (request) => {
    if (request.url().includes("/favorite?")) writes.push(request.method());
  });
  await other.goto(page.url());
  await other
    .getByRole("article")
    .filter({ hasText: initial.sealedInfo ? "크기 잠김" : "4 MiB" })
    .getByRole("button", { name: "암호화된 파일", exact: true })
    .click();
  const changed = await rename("secret.txt", "label.txt");
  await other.getByRole("button", { name: "즐겨찾기 추가" }).click();
  await expect(other.getByRole("alert")).toContainText("변경을 중지");
  expect(writes).toEqual([]);
  await other.close();
  expect(changed.revision).toBeGreaterThan(initial.revision);
  expect(changed.version).toBe(initial.version);
  expect(changed.metadataId).toBeTruthy();
  expect(changed.metadataId).not.toBe(initial.metadataId);
  expect(changed.metadataRevision).toBe((initial.metadataRevision ?? 0) + 1);
  expect(changed.name).toMatch(/^d2\./);
  expect(changed.name).not.toContain("label.txt");
  await page.evaluate(() =>
    Reflect.deleteProperty(window, "showSaveFilePicker"),
  );
  await click("label.txt");
  const pending = page.waitForEvent("download");
  await click("다운로드");
  const download = await pending;
  expect(download.suggestedFilename()).toBe("label.txt");
  const bytes = await readFile(await download.path());
  expect(bytes.subarray(0, 16).toString()).toBe("original content");
  const back = await rename("label.txt", "secret.txt");
  expect(back.metadataRevision).toBe(changed.metadataRevision! + 1);
  expect(back.name.split(".")[2]).not.toEqual(changed.name.split(".")[2]);
  return back;
}
