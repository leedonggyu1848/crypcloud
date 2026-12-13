// Run from web/ with ffmpeg and Playwright Chromium installed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { createServer } from "vite";

const dir = mkdtempSync(join(tmpdir(), "dash-"));
const server = await createServer({
  configFile: false,
  server: { host: "127.0.0.1", port: 0, hmr: false },
});
let browser;
try {
  const path = join(dir, "input.mp4");
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=320x180:rate=24",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440",
    "-t",
    "25.5",
    "-c:v",
    "libx264",
    "-g",
    "96",
    "-sc_threshold",
    "0",
    "-c:a",
    "aac",
    "-movflags",
    "+faststart",
    path,
  ]);
  await server.listen();
  browser = await chromium.launch();
  const page = await browser.newPage();
  page.on("pageerror", (error) => process.stderr.write(String(error) + "\n"));
  await page.route("**/fixture", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<input type=file><video muted></video>",
    }),
  );
  await page.goto(server.resolvedUrls.local[0] + "fixture");
  await page.locator("input").setInputFiles(path);
  const result = await page.evaluate(async () =>
    (await import("../scripts/dashFixture.ts")).check(),
  );
  assert.equal(result.segments, 7);
  assert.equal(result.detached, true);
  assert.equal(result.previewMatches, true);
  assert.ok(result.initial.includes(1) && Math.max(...result.initial) <= 2);
  process.stdout.write("DASH Chromium playback passed\n");
} finally {
  await browser?.close();
  await server.close();
  rmSync(dir, { recursive: true, force: true });
}
