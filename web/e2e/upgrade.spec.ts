import { verifyRename } from "./display.ts";
import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { type Item, snapshotSchema } from "../src/api/schemas.ts";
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
        metadataId: file.metadataId ?? null,
        metadataRevision: file.metadataRevision ?? 0,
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
    await page.getByText("video.mp4", { exact: true }).first().click();
    await page.getByRole("button", { name: "재생", exact: true }).click();
    await expect
      .poll(() =>
        page
          .locator(".video-player > video")
          .evaluate((v: HTMLVideoElement) => v.currentTime),
      )
      .toBeGreaterThan(0.1);
    await page.keyboard.press("Escape");
    await verifyLegacyDash(page);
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
    await verifyLegacyRestore(page, origin, renamed);
    await page.click('[title="키 잠금"]');
    await expect(page.locator(".dirs")).toContainText("암호화된 폴더");
  });
}

async function verifyLegacyRestore(page: Page, origin: string, renamed: Item) {
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  const currentFile = async () => {
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(".workspace")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    const snapshot = snapshotSchema.parse(
      await (await page.request.get(origin + "/api/library")).json(),
    );
    const item = snapshot.files.find((file) => file.id === renamed.id)!;
    expect(item.metadataId).toBe(renamed.metadataId);
    expect(item.metadataRevision).toBe(renamed.metadataRevision);
    expect(item.name).toBe(renamed.name);
    return item;
  };
  await click("secret.txt");
  await page.getByText("더보기", { exact: true }).click();
  await click("원본 교체");
  await page.locator("input[type=file]").setInputFiles({
    name: "replacement.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("replacement content"),
  });
  page.once("dialog", (dialog) => dialog.accept());
  await click("교체");
  await expect(page.getByLabel("업로드 진행률")).toBeHidden();
  const replacement = await currentFile();
  expect(replacement.revision).toBeGreaterThan(renamed.revision);
  expect(replacement.version).not.toBe(renamed.version);
  await click("secret.txt");
  await page.getByText("이전 버전", { exact: true }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await click("버전 복원");
  const restored = await currentFile();
  expect(restored.revision).toBeGreaterThan(replacement.revision);
  expect(restored.version).toBe(renamed.version);
  await click("secret.txt");
  await click("미리보기");
  await expect(page.locator("pre")).toContainText("original content");
  await page.keyboard.press("Escape");
}
async function verifyLegacyDash(page: Page) {
  await page.getByText("video.mp4", { exact: true }).first().click();
  await page.getByRole("button", { name: "MPEG-DASH", exact: true }).click();
  await expect(page.getByText("DASH", { exact: true })).toBeVisible();
  const video = page.locator(".video-player > video");
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeGreaterThan(0.1);
  await video.evaluate((v: HTMLVideoElement) => {
    v.pause();
    v.currentTime = 8.5;
  });
  await expect
    .poll(() =>
      video.evaluate((v: HTMLVideoElement) =>
        !v.seeking && v.readyState >= 2 ? v.currentTime : -1,
      ),
    )
    .toBeCloseTo(8.5, 1);
  await page.keyboard.press("Escape");
}
