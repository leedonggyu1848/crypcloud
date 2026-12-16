import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import { snapshotSchema } from "../src/api/schemas.ts";
async function changeProtection(
  page: Page,
  click: () => Promise<void>,
  mode: string,
) {
  const [message] = await Promise.all([
    page.waitForEvent("dialog").then(async (dialog) => {
      await dialog.accept();
      return dialog.message();
    }),
    click(),
  ]);
  expect(message).toContain("\n" + mode + "로 전환");
  expect(message).toContain("파일명");
}
export async function verifyHistory(
  page: Page,
  click: (name: string) => Promise<void>,
  original: Buffer,
  fileId: string,
) {
  await page.keyboard.press("Escape");
  await page.evaluate(() =>
    Reflect.deleteProperty(window, "showSaveFilePicker"),
  );
  await click("secret.txt");
  await page.getByText("이전 버전", { exact: true }).click();
  await expect(
    page.getByText("복원 가능한 이전 버전이 없습니다."),
  ).toBeVisible();
  await page.getByText("더보기", { exact: true }).click();
  const files = async () =>
    snapshotSchema.parse(
      await (
        await page.request.get(process.env.E2E_ORIGIN + "/api/library")
      ).json(),
    ).files;
  const current = async () =>
    (await files()).find((file) => file.id === fileId)!;
  const initial = await current();
  await click("원본 교체");
  await page.locator("input[type=file]").setInputFiles({
    name: "changed.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("new plain content"),
  });
  await page.locator(".upload-row select").selectOption("plain");
  await changeProtection(page, () => click("교체"), "비암호화");
  await expect(page.getByLabel("업로드 진행률")).toBeHidden();
  await expect(
    page.getByRole("button", { name: "changed.txt", exact: true }),
  ).toBeVisible();
  const replacement = await current();
  expect(replacement.revision).toBeGreaterThan(initial.revision);
  expect(replacement.version).not.toBe(initial.version);
  let previous = replacement;
  for (const [name, next, content] of [
    ["changed.txt", "secret.txt", "original content"],
    ["secret.txt", "changed.txt", "new plain content"],
  ] as const) {
    await click(name);
    await page.getByText("이전 버전", { exact: true }).click();
    await changeProtection(
      page,
      () => click("버전 복원"),
      next === "secret.txt" ? "암호화" : "비암호화",
    );
    await click(next);
    const restored = await current();
    expect(restored.version).toBe(
      next === "secret.txt" ? initial.version : replacement.version,
    );
    expect(restored.revision).toBeGreaterThan(previous.revision);
    expect(restored.metadataRevision).toBeGreaterThan(
      previous.metadataRevision!,
    );
    previous = restored;
    const download = page.waitForEvent("download");
    await click("다운로드");
    const bytes = await readFile(await (await download).path());
    const expected = next === "secret.txt" ? original : Buffer.from(content);
    expect(bytes.length).toBe(expected.length);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(
      createHash("sha256").update(expected).digest("hex"),
    );
    await click(next);
    await click("미리보기");
    await expect(page.locator("pre")).toContainText(content);
    await page.keyboard.press("Escape");
  }
  await raceTabs(page);
}

async function raceTabs(page: Page) {
  const other = await page.context().newPage();
  try {
    await other.goto(page.url());
    const tabs = [page, other];
    await Promise.all(
      tabs.map(async (tab) => {
        await tab
          .getByRole("button", { name: "changed.txt", exact: true })
          .click();
        await tab.getByText("이전 버전", { exact: true }).click();
        await expect(
          tab.getByRole("button", { name: "버전 복원" }),
        ).toBeVisible();
        tab.once("dialog", (dialog) => dialog.accept());
      }),
    );
    // Exercise the server conflict only after both local guards have passed.
    // Otherwise the winner can advance IndexedDB before the second click.
    let release!: () => void;
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    let arrivals = 0;
    await Promise.all(
      tabs.map((tab) =>
        tab.route(
          /\/restore\?revision=/,
          async (route) => {
            if (++arrivals === tabs.length) release();
            await ready;
            await route.continue();
          },
          { times: 1 },
        ),
      ),
    );
    const responses = tabs.map((tab) =>
      tab.waitForResponse((response) =>
        response.url().includes("/restore?revision="),
      ),
    );
    await Promise.all(
      tabs.map((tab) => tab.getByRole("button", { name: "버전 복원" }).click()),
    );
    const results = await Promise.all(responses);
    const statuses = results.map((response) => response.status());
    expect(statuses.toSorted((a, b) => a - b)).toEqual([200, 409]);
    const loser = tabs[statuses.indexOf(409)]!;
    await expect(loser.getByRole("alert")).toContainText(
      "파일이 변경되었습니다",
    );
    const name = loser === page ? "secret.txt" : "암호화된 파일";
    await loser
      .getByRole("article")
      .filter({ hasText: name === "secret.txt" ? "4 MiB" : "크기 잠김" })
      .first()
      .getByRole("button", { name, exact: true })
      .click();
    await loser.getByText("이전 버전", { exact: true }).click();
    await expect(loser.getByText(/17 B · 비암호화/)).toBeVisible();
    loser.once("dialog", (dialog) => dialog.accept());
    const retry = loser.waitForResponse((response) =>
      response.url().includes("/restore?revision="),
    );
    await loser.getByRole("button", { name: "버전 복원" }).click();
    expect((await retry).status()).toBe(200);
    await expect(
      loser.getByRole("button", { name: "changed.txt", exact: true }),
    ).toBeVisible();
  } finally {
    await other.close();
  }
}
