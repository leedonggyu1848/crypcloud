import { verifyRename } from "./display.ts";
import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { snapshotSchema } from "../src/api/schemas.ts";
test.use({ channel: "chrome" });
if (process.env.E2E_LEGACY) {
  test("legacy admin keeps vault, reservations, playback and key", async ({
    page,
  }) => {
    const origin = process.env.E2E_ORIGIN!;
    if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin))
      throw Error("Use disposable localhost");
    const legacy = z
      .object({ library: snapshotSchema, pass: z.string(), key: z.string() })
      .parse(JSON.parse(await readFile(process.env.E2E_LEGACY!, "utf8")));
    await page.goto(origin);
    await page.fill("[name=password]", process.env.ADMIN_PASSWORD!);
    await page.getByRole("button", { name: "로그인" }).click();
    await expect(page.locator(".library")).toBeVisible();
    const current = snapshotSchema.parse(
      await (await page.request.get(origin + "/api/library")).json(),
    );
    expect(current).toEqual({
      ...legacy.library,
      files: legacy.library.files.map((file) => ({
        ...file,
        metadataId: null,
        metadataRevision: 0,
      })),
    });
    expect(current.files.some((f) => f.playback)).toBe(true);
    await page.click('[title="키 관리"]');
    await page.locator("[role=dialog] input[type=password]").fill(legacy.pass);
    await page.locator("input[type=file]").setInputFiles({
      name: "old.key",
      mimeType: "application/octet-stream",
      buffer: Buffer.from(legacy.key, "base64"),
    });
    await page.getByRole("button", { name: "secret.txt", exact: true }).click();
    await page.getByRole("button", { name: "미리보기", exact: true }).click();
    await expect(page.locator("pre")).toContainText("original content");
    await page.keyboard.press("Escape");
    const renamed = await verifyRename(
      page,
      current.files.find((f) => f.mode === "ENCRYPTED" && !f.playback)!,
    );
    await expect(page.locator(".dirs")).toContainText("legacy-folder");
    await page.getByRole("button", { name: "새 폴더" }).click();
    page.once("dialog", (dialog) => dialog.accept());
    await page
      .getByRole("button", { name: "남은 일반 폴더명 전환 (1)" })
      .click();
    await expect(page.getByRole("alert")).toContainText("전환 완료");
    const converted = snapshotSchema.parse(
      await (await page.request.get(origin + "/api/library")).json(),
    );
    expect(converted.folders[0]?.id).toBe(current.folders[0]?.id);
    expect(converted.folders[0]?.sealedName).toMatch(/^f1\./);
    expect(JSON.stringify(converted.folders)).not.toContain("legacy-folder");
    expect(converted.files.find((f) => f.id === renamed.id)).toEqual(renamed);
    await expect(page.locator(".dirs")).toContainText("legacy-folder");
    await page.click('[title="키 잠금"]');
    await expect(page.locator(".dirs")).toContainText("암호화된 폴더");
  });
}
