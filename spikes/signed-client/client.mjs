import { verify } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";

const origin = "https://crypcloud.invalid";
const types = {
  ".js": "text/javascript",
  ".html": "text/html",
  ".css": "text/css",
  ".svg": "image/svg+xml",
};
const headers = {
  "x-content-type-options": "nosniff",
  "content-security-policy":
    "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src blob:; base-uri 'none'; form-action 'none'",
};

function verifiedFiles() {
  const anchor = readFileSync(join(import.meta.dirname, "anchor.pem"));
  const release = readFileSync(join(import.meta.dirname, "app.signed"));
  const payload = release.subarray(64);
  if (!verify(null, payload, anchor, release.subarray(0, 64))) {
    throw Error("서명 검증 실패");
  }
  return new Map(Object.entries(JSON.parse(payload)));
}

async function serve(route, files, api, backend) {
  const request = route.request();
  const url = new URL(request.url());
  if (url.origin !== origin) return route.abort();
  const path = url.pathname === "/" ? "/index.html" : url.pathname;
  if (files.has(path)) {
    return route.fulfill({
      headers,
      contentType: types[extname(path)],
      body: Buffer.from(files.get(path), "base64"),
    });
  }
  if (
    !path.startsWith("/api/") ||
    !["fetch", "xhr", "image"].includes(request.resourceType())
  ) {
    return route.abort();
  }

  // Keep cookies in the API context. Never forward redirects or active response headers.
  const allowed = ["content-type", "x-account", "x-csrf-token", "x-sha256"];
  const response = await api.fetch(backend + path + url.search, {
    method: request.method(),
    headers: Object.fromEntries(
      Object.entries(request.headers()).filter(([name]) =>
        allowed.includes(name),
      ),
    ),
    data: request.postDataBuffer() ?? undefined,
    maxRedirects: 0,
  });
  try {
    if (response.status() >= 300 && response.status() < 400)
      return route.abort();
    const retry = response.headers()["retry-after"];
    // Spring's auth window is configured in signed 32-bit seconds.
    const forwardRetry =
      response.status() === 429 &&
      /^\d+$/.test(retry) &&
      Number(retry) <= 2_147_483_647;
    return route.fulfill({
      status: response.status(),
      headers: forwardRetry
        ? { ...headers, "retry-after": String(Number(retry)) }
        : headers,
      contentType:
        request.resourceType() === "image"
          ? "image/webp"
          : "application/octet-stream",
      body: await response.body(),
    });
  } finally {
    await response.dispose();
  }
}

export async function launch(port, headless = false) {
  const files = verifiedFiles();
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)
    throw Error("로컬 API 포트를 지정하세요.");
  const { chromium } = await import("./playwright-core/index.mjs");
  const browser = await chromium.launch({ headless, chromiumSandbox: true });
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    await context.route("**/*", (route) =>
      serve(route, files, context.request, "http://127.0.0.1:" + port).catch(
        () => route.abort(),
      ),
    );
    const page = await context.newPage();
    page.once("close", () => browser.close());
    await page.goto(origin);
    return page;
  } catch (error) {
    await browser.close();
    throw error;
  }
}

if (import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    await launch(process.argv[2]);
  } catch (error) {
    console.error(error.message);
    console.error(
      "실행 중단. 설치 파일이 없거나 서명이 잘못되면 신뢰한 경로에서 다시 설치하세요.",
    );
    process.exitCode = 1;
  }
}
