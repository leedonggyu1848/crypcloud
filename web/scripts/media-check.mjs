import { snapshotSchema } from "../src/api/schemas.ts";
import { chromium, firefox, webkit, devices, expect } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, open, readFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { measurePlayback } from "./media-playback.mjs";

const [, , port, jvm] = process.argv;
if (!/^\d+$/.test(port) || !process.env.ADMIN_PASSWORD)
  throw Error("Use scripts/media-check.sh");
const origin = "http://127.0.0.1:" + port;
const pass = randomBytes(24).toString("hex");
const boundary = 128 * 1024 * 1024;
/** @type {Map<string,string>} */
const hashes = new Map();
let profile = "seed";
let attempt = 0;
const report = (value) =>
  process.stdout.write(JSON.stringify({ profile, attempt, ...value }) + "\n");
async function hash(path) {
  const sha = createHash("sha256");
  for await (const chunk of createReadStream(path)) sha.update(chunk);
  return sha.digest("hex");
}
async function binary(path, offset) {
  const f = await open(path, "wx");
  try {
    await f.truncate(boundary + offset);
    for (let i = 0; i < 32; i++)
      await f.write(randomBytes(64), 0, 64, i * 4194304);
    await f.write(Buffer.from("end"), 0, 3, boundary + offset - 3);
  } finally {
    await f.close();
  }
}
async function fixtures() {
  for (const mode of ["plain", "secure"]) {
    for (const offset of [-1, 0, 1]) {
      const path = mode + offset + ".bin";
      await binary(path, offset);
      hashes.set(path, await hash(path));
    }
    const movie = mode + ".mp4";
    await copyFile("clip.mp4", movie);
    hashes.set(movie, await hash(movie));
  }
  await copyFile("clip.mp4", "original.mp4");
  hashes.set("original.mp4", await hash("original.mp4"));
  hashes.set("silent.mp4", await hash("silent.mp4"));
  await writeFile("broken.mp4", "invalid synthetic MP4");
  hashes.set("broken.mp4", await hash("broken.mp4"));
}
/** @param {import("@playwright/test").Page} page */
const button = (page, name) =>
  page.getByRole("button", { name: String(name), exact: true });
/** @param {import("@playwright/test").Page} page */
const choose = (page, name) => button(page, name).first().click();
/** @param {import("@playwright/test").Page} page */
const dialog = (page) => page.getByRole("dialog");
/** @param {import("@playwright/test").Page} page */
async function unlock(page, seed) {
  await page.goto(origin);
  await page.fill("[name=password]", process.env.ADMIN_PASSWORD);
  await choose(page, "로그인");
  await page.click('[title="키 관리"]');
  const input = dialog(page).locator("input[type=password]");
  if (seed) {
    await input.fill(pass);
    const result = page.waitForEvent("download");
    await choose(page, "키 생성");
    await (await result).saveAs(resolve("test.key"));
  }
  await input.fill(pass);
  await page.locator("input[type=file]").setInputFiles({
    name: "test.key",
    mimeType: "application/octet-stream",
    buffer: await readFile("test.key"),
  });
  await page.locator('[title="키 잠금"]').waitFor();
}
/** @param {import("@playwright/test").Page} page */
async function upload(page) {
  for (const name of hashes.keys()) {
    report({ upload: name });
    await choose(page, "업로드");
    await page.locator("input[type=file]").setInputFiles(resolve(name));
    if (name.startsWith("plain"))
      await page.locator("select").last().selectOption("plain");
    if (
      name.endsWith(".mp4") &&
      !["broken.mp4", "original.mp4"].includes(name)
    ) {
      await page.getByLabel(/MP4 재생용 사본/).check();
      await expect(page.getByText(/호환 MP4 · 재인코딩 없음/)).toBeVisible({
        timeout: 20000,
      });
    }
    await choose(page, "1개 업로드");
    await dialog(page).waitFor({ state: "hidden", timeout: 60000 });
    await button(page, name).first().waitFor();
  }
  const library = snapshotSchema.parse(
    await (await page.request.get(origin + "/api/library")).json(),
  );
  expect(library.files.filter((f) => f.playback)).toHaveLength(3);
  expect(library.files.filter((f) => f.mode === "PLAIN")).toHaveLength(4);
}
/** @param {import("@playwright/test").Page} page */
async function verifyDownload(page, name, trigger) {
  const result = page.waitForEvent("download", { timeout: 60000 });
  const [file] = await Promise.all([result, trigger()]);
  expect(await hash(await file.path())).toBe(hashes.get(name));
  await file.delete();
}
/** @param {import("@playwright/test").Page} page */
const save = (page) => dialog(page).getByTitle("다운로드").click();
/** @param {import("@playwright/test").Page} page */
async function storage(page) {
  const picker = await page.evaluate(() => Boolean(window.nativePicker));
  report({ picker });
  for (const name of hashes.keys()) {
    if (name === "broken.mp4") continue;
    await choose(page, name);
    if (/(plain|secure)1\.bin/.test(name)) {
      await save(page);
      await expect(dialog(page).getByRole("alert")).toContainText("128 MiB");
      await page.getByTitle("닫기", { exact: true }).click();
      report({ name, blocked: true });
    } else {
      await verifyDownload(page, name, () => save(page));
      report({ name, sha256: true });
    }
  }
  if (picker) await stream(page);
}
/** @param {import("@playwright/test").Page} page */
async function stream(page) {
  await page.evaluate(() => {
    window.showSaveFilePicker = async ({ suggestedName }) =>
      (await navigator.storage.getDirectory()).getFileHandle(suggestedName, {
        create: true,
      });
  });
  for (const name of ["plain1.bin", "secure1.bin"]) {
    await choose(page, name);
    await save(page);
    await dialog(page).waitFor({ state: "hidden", timeout: 60000 });
    const digest = await page.evaluate(async (filename) => {
      const root = await navigator.storage.getDirectory();
      const file = await (await root.getFileHandle(filename)).getFile();
      const result = await crypto.subtle.digest(
        "SHA-256",
        await file.arrayBuffer(),
      );
      await root.removeEntry(filename);
      return Array.from(new Uint8Array(result), (x) =>
        x.toString(16).padStart(2, "0"),
      ).join("");
    }, name);
    expect(digest).toBe(hashes.get(name));
    report({ name, opfs: true });
  }
  await page.evaluate(() => {
    delete window.showSaveFilePicker;
  });
}
/** @param {import("@playwright/test").Page} page */
async function recovery(page) {
  await choose(page, "broken.mp4");
  await choose(page, "재생");
  await verifyDownload(page, "broken.mp4", () => choose(page, "원본 다운로드"));
  report({ name: "broken.mp4", fallbackHash: true });
  await choose(page, "secure0.bin");
  let release;
  const gate = new Promise((resume) => {
    release = resume;
  });
  await page.route("**/parts/0", async (route) => {
    await gate;
    await route.continue();
  });
  const pending = page.waitForRequest("**/parts/0");
  await save(page);
  await pending;
  await dialog(page).getByTitle("취소").click();
  release();
  await expect(dialog(page).getByTitle("다운로드")).toBeEnabled();
  await page.unroute("**/parts/0");
  report({ cancel: true });
  await page.context().clearCookies();
  await save(page);
  await page.locator("[name=password]").waitFor();
  report({ expired: true });
}
/** @param {import("@playwright/test").Page} page */
async function freeze(page) {
  const session = await page.context().newCDPSession(page);
  await session.send("Page.setWebLifecycleState", { state: "frozen" });
  await new Promise((resume) => setTimeout(resume, 1000));
  await session.send("Page.setWebLifecycleState", { state: "active" });
  await session.detach();
  const video = page.locator("video");
  const before = await video.evaluate((v) => Number(v.currentTime));
  await expect
    .poll(() => video.evaluate((v) => Number(v.currentTime)))
    .toBeGreaterThan(before + 0.1);
  report({ freezeResume: true });
}
/** @param {import("@playwright/test").Page} page */
async function playback(page, touch, chrome) {
  for (const name of [
    "silent.mp4",
    "original.mp4",
    "secure.mp4",
    "plain.mp4",
  ]) {
    await choose(page, name);
    try {
      const result = await measurePlayback(page, touch, name !== "silent.mp4");
      report({ name, ...result });
      if (result.fallback) {
        await verifyDownload(page, name, () => choose(page, "원본 다운로드"));
        report({ name, fallbackHash: true });
        continue;
      }
      if (name === "silent.mp4" && chrome && !touch) await freeze(page);
    } catch (error) {
      report({ name, failed: String(error).slice(0, 240) });
      process.exitCode = 1;
    }

    await page.getByTitle("닫기", { exact: true }).click();
  }
}
function monitor() {
  let browser = 0,
    server = 0;
  const sample = () => {
    const rows = execFileSync("ps", ["-axo", "pid=,ppid=,rss=,comm="], {
      encoding: "utf8",
    })
      .trim()
      .split("\n")
      .filter((row) => !row.endsWith(" ps") && !row.endsWith("/ps"))
      .map((row) => row.trim().split(/\s+/, 3).map(Number));
    const tree = (root) =>
      rows.reduce(
        (sum, [id, parent]) => (parent === root ? sum + tree(id) : sum),
        rows.find(([id]) => id === root)?.[2] ?? 0,
      );
    // Only the launched browser and ps are children of the Node probe.
    const rss = rows.reduce(
      (sum, [id, parent]) => (parent === process.pid ? sum + tree(id) : sum),
      0,
    );
    browser = Math.max(browser, rss);
    server = Math.max(server, tree(Number(jvm)));
  };
  sample();
  const timer = setInterval(sample, 250);
  return () => {
    clearInterval(timer);
    report({ browserTreeKiB: browser, jvmTreeKiB: server });
  };
}
/** @param {import("@playwright/test").BrowserType} engine */
async function run(engine, device, seed) {
  const browser = await engine.launch(
    engine === chromium ? { channel: "chrome" } : {},
  );
  const done = monitor();
  try {
    const page = await browser.newPage(device ? devices[device] : {});
    page.setDefaultTimeout(12000);
    report({
      engine: engine.name(),
      version: browser.version(),
      device: String(device ?? "desktop"),
    });
    page.on("pageerror", (e) => report({ error: e.message }));
    await unlock(page, seed);
    if (seed) return await upload(page);
    await page.evaluate(() => {
      window.nativePicker = typeof window.showSaveFilePicker === "function";
      delete window.showSaveFilePicker;
    });
    await playback(page, Boolean(device), engine === chromium);
    await storage(page);
    await recovery(page);
  } finally {
    done();
    await browser.close();
  }
}
/** @type {Map<string,[import("@playwright/test").BrowserType,string?]>} */
const profiles = new Map([
  ["chrome", [chromium]],
  ["firefox", [firefox]],
  ["webkit", [webkit]],
  ["pixel", [chromium, "Pixel 7"]],
  ["iphone", [webkit, "iPhone 15"]],
]);
const selected = process.env.MEDIA_PROFILES?.split(",") ?? [...profiles.keys()];
const attempts = Number(process.env.MEDIA_ATTEMPTS ?? 1);
if (
  !Number.isSafeInteger(attempts) ||
  attempts < 1 ||
  selected.some((key) => !profiles.has(key)) ||
  new Set(selected).size !== selected.length
)
  throw Error(
    "Use unique chrome,firefox,webkit,pixel,iphone profiles and a positive integer attempt count",
  );
await fixtures();
await run(chromium, undefined, true);
for (profile of selected) {
  const [engine, device] = profiles.get(profile);
  for (attempt = 1; attempt <= attempts; attempt++) {
    try {
      await run(engine, device, false);
    } catch (error) {
      report({ failed: "profile" });
      process.stderr.write(String(error) + "\n");
      process.exitCode = 1;
    }
  }
}
