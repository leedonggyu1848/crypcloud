import { observeUploads } from "./uploadBodies.ts";
import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { prepare } from "./prepare.ts";
import { snapshotSchema } from "../src/api/schemas.ts";

test.use({ channel: "chrome" });
const hash = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
test("encrypted originals in one bucket hide metadata and restore exact bytes", async ({
  page,
}) => {
  await prepare(page);
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  const files = [
    { name: "a", mimeType: "text/plain", buffer: Buffer.alloc(0) },
    {
      name: "사진🌍.png",
      mimeType: "image/png",
      buffer: Buffer.alloc(65536, 3),
    },
    {
      name: "긴 이름.txt",
      mimeType: "application/x-private",
      buffer: Buffer.alloc(9, 42),
    },
  ];
  const requests: string[] = [];
  const parts: number[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/uploads")) requests.push(r.postData()!);
  });
  await observeUploads(page, (url, body) => {
    if (url.endsWith("/parts/0")) parts.push(body.length);
  });
  await click("업로드");
  await page.locator("input[type=file]").setInputFiles(files);
  await click("3개 업로드");
  await expect(page.getByLabel("업로드 진행률")).toBeHidden({ timeout: 90000 });
  expect(parts).toEqual(files.map(() => 65552));
  expect(requests).toHaveLength(3);
  for (const request of requests)
    expect(JSON.parse(request)).toEqual({
      mode: "ENCRYPTED",
      size: 65536,
      mime: "application/octet-stream",
    });
  const url = process.env.E2E_ORIGIN!;
  const snapshot = snapshotSchema.parse(
    await (await page.request.get(url + "/api/library")).json(),
  );
  expect(snapshot.used).toBe(3 * 65552);
  expect(snapshot.files).toHaveLength(3);
  const lengths = new Set<number>();
  for (const item of snapshot.files) {
    expect(item).toMatchObject({
      size: 65536,
      mime: "application/octet-stream",
    });
    expect(item.name).toHaveLength(1490);
    expect(item.sealedInfo).toHaveLength(581);
    const version = url + "/api/versions/" + item.version;
    const body = await (await page.request.get(version)).text();
    expect(body).toContain("m2." + item.sealedInfo + ".");
    lengths.add(body.length);
    expect(
      await (await page.request.get(version + "/parts/0")).body(),
    ).toHaveLength(65552);
  }
  expect(lengths.size).toBe(1);
  await page.evaluate(() =>
    Reflect.deleteProperty(window, "showSaveFilePicker"),
  );
  for (const file of files) {
    await click(file.name);
    const pending = page.waitForEvent("download");
    await click("다운로드");
    const download = await pending;
    expect(download.suggestedFilename()).toBe(file.name);
    expect(hash(await readFile(await download.path()))).toBe(hash(file.buffer));
  }
});
