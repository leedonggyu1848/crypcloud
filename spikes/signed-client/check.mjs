import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, generateKeyPairSync, sign } from "node:crypto";
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "../../web/node_modules/playwright-core/index.mjs";

const [, , home, port] = process.argv;
const client = join(home, "client.mjs");
const file = join(home, "app.signed");
const release = readFileSync(file);
const payload = release.subarray(64);
const foreign = generateKeyPairSync("ed25519").privateKey;
for (const [name, candidate] of [
  ["missing release", null],
  ["unsigned", payload],
  ["tampered", Buffer.concat([release, Buffer.from(" ")])],
  ["foreign key", Buffer.concat([sign(null, payload, foreign), payload])],
]) {
  if (candidate) writeFileSync(file, candidate);
  else unlinkSync(file);
  const result = spawnSync(process.execPath, [client, port], {
    encoding: "utf8",
    timeout: 5000,
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /실행 중단/);
  assert.match(result.stderr, candidate ? /서명 검증 실패/ : /ENOENT/);
  console.log("Rejected", name);
}
writeFileSync(file, release);

const pass = randomBytes(16).toString("hex");
const original = randomBytes(4194320);
const click = (page, name) =>
  page.getByRole("button", { name, exact: true }).click();
async function login(page) {
  await page.fill("[name=password]", process.env.ADMIN_PASSWORD);
  await click(page, "로그인");
  await page.click('[title="키 관리"]');
  await page.fill("[role=dialog] input[type=password]", pass);
}
async function unlock(page, buffer) {
  await page.setInputFiles("input[type=file]", {
    name: "test.key",
    mimeType: "application/octet-stream",
    buffer,
  });
  await page.waitForSelector('[title="키 잠금"]');
}

async function seedWeb() {
  const browser = await chromium.launch({ chromiumSandbox: true });
  try {
    const page = await browser.newPage();
    await page.goto("http://127.0.0.1:" + port);
    await login(page);
    const download = page.waitForEvent("download");
    await click(page, "키 생성");
    const key = readFileSync(await (await download).path());
    await page.fill("[role=dialog] input[type=password]", pass);
    await unlock(page, key);
    await click(page, "업로드");
    await page.setInputFiles("input[type=file]", {
      name: "secret.bin",
      mimeType: "application/octet-stream",
      buffer: original,
    });
    await click(page, "1개 업로드");
    await page
      .getByRole("button", { name: "secret.bin", exact: true })
      .waitFor();
    return key;
  } finally {
    await browser.close();
  }
}

const { launch } = await import(pathToFileURL(client));
async function checkRetryAfter() {
  const server = createServer((req, res) => {
    const delay = req.url.split("/").pop();
    res
      .writeHead(delay === "200" ? 200 : 429, {
        "Retry-After": delay,
        "X-Test-Only": "private",
      })
      .end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  let page;
  try {
    page = await launch(String(server.address().port), true);
    for (const delay of ["42", "-1", "1.5", "1e3", "2147483648", "200"]) {
      const result = await page.evaluate(async (delay) => {
        const { headers } = await fetch("/api/test/" + delay);
        return [headers.get("Retry-After"), headers.get("X-Test-Only")];
      }, delay);
      assert.deepEqual(result, [delay === "42" ? "42" : null, null]);
    }
    console.log("Forwarded only valid 429 retry seconds");
  } finally {
    server.close();
    await page?.context().browser().close();
  }
}

await checkRetryAfter();
const key = await seedWeb();
console.log("Web upload complete");
const page = await launch(port, true);
try {
  const blocked = await page.evaluate(async () => {
    const missing = await fetch("/assets/missing.js").then(
      () => false,
      () => true,
    );
    const apiScript = await new Promise((resolve) => {
      const preload = document.createElement("link");
      preload.rel = "preload";
      preload.as = "script";
      preload.href = "/api/session";
      preload.onload = () => resolve(false);
      preload.onerror = () => resolve(true);
      document.head.append(preload);
    });
    return { missing, apiScript };
  });
  assert.deepEqual(blocked, { missing: true, apiScript: true });
  console.log("Blocked missing asset and API script preload");
  await login(page);
  await page.getByText("암호화된 파일", { exact: true }).first().waitFor();
  await unlock(page, key);
  await page.evaluate(() =>
    Reflect.deleteProperty(window, "showSaveFilePicker"),
  );
  await click(page, "secret.bin");
  const download = page.waitForEvent("download");
  await click(page, "다운로드");
  assert(original.equals(readFileSync(await (await download).path())));
  console.log("Signed client restored identical bytes:", original.length);
} finally {
  await page.context().browser().close();
}
