import { expect, type Page } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { snapshotSchema } from "../src/api/schemas.ts";

export async function captureLegacy(
  page: Page,
  url: string,
  pass: string,
  key: Buffer,
) {
  if (process.env.E2E_CAPTURE) {
    await page.getByRole("button", { name: "새 폴더" }).click();
    await page.fill("[name=title]", "legacy-folder");
    await page.getByRole("button", { name: "만들기" }).click();
    await expect(page.locator(".dirs")).toContainText("legacy-folder");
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
