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
  const changed = await rename("secret.txt", "label.txt");
  expect(changed.version).toBe(initial.version);
  expect(changed.metadataId).toBeTruthy();
  expect(changed.metadataId).not.toBe(initial.metadataId);
  expect(changed.metadataRevision).toBe((initial.metadataRevision ?? 0) + 1);
  expect(changed.name).toMatch(/^d1\./);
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
