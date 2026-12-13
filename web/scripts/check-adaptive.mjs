import { z } from "zod";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { build } from "vite";

const file = { version: randomUUID(), mode: "PLAIN" };
const folder = await mkdtemp(join(tmpdir(), "adaptive-"));
const origin = "http://127.0.0.1";
/** @param {number} height */
async function encode(height, kbps) {
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=" + (height * 16) / 9 + "x" + height + ":rate=24",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=880:sample_rate=48000",
      "-vf",
      "drawbox=w=64:h=64:color=black:t=fill,drawbox=w=64:h=64:color=white:t=fill:enable='between(mod(t,2),1,1.25)'",
      "-af",
      "volume=0:enable='not(between(mod(t,2),1,1.25))'",
      "-t",
      "64",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-g",
      "96",
      "-b:v",
      kbps + "k",
      "-minrate",
      kbps + "k",
      "-maxrate",
      kbps + "k",
      "-bufsize",
      kbps + "k",
      "-x264-params",
      "nal-hrd=cbr",
      "-c:a",
      "aac",
      "-b:a",
      "64k",
      "-f",
      "hls",
      "-hls_time",
      "4",
      "-hls_segment_type",
      "fmp4",
      "-hls_segment_filename",
      "%d.m4s",
      "movie.m3u8",
    ],
    { cwd: folder },
  );
  const parts = await Promise.all(
    Array.from({ length: 17 }, (_, i) =>
      readFile(join(folder, i ? i - 1 + ".m4s" : "init.mp4")),
    ),
  );
  const copy = {
    id: randomUUID(),
    height,
    size: parts.reduce((s, p) => s + p.length, 0),
  };
  const manifest = JSON.stringify({
    id: copy.id,
    height,
    source: file.version,
    salt: Buffer.alloc(32).toString("base64"),
    durations: Array(16).fill(4),
  });
  const digests = parts.map((part) =>
    createHash("sha256").update(part).digest("hex"),
  );
  return { copy, parts, description: { manifest, digests } };
}

// Bits per millisecond. Split a transfer at each change of capacity.
function duration(bytes, at) {
  let bits = bytes * 8,
    ms = 0;
  for (const [end, speed] of [
    [4000, 5000],
    [28000, 420],
    [Infinity, 5000],
  ]) {
    const time = Math.min(Math.max(0, end - at - ms), bits / speed);
    bits -= time * speed;
    ms += time;
  }
  return ms;
}

/** @param {import("playwright").Page} page
 * @param {Awaited<ReturnType<typeof encode>>[]} variants */
async function serveVariants(page, variants, mode) {
  const copies = variants.map((v) => v.copy);
  let start;
  async function throttle(bytes) {
    if (mode === "seek") return;
    start ??= performance.now();
    await delay(duration(bytes, performance.now() - start));
  }
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const path = url.pathname;
    if (
      path === "/scripts/adaptive.html" ||
      /^\/assets\/[\w.-]+\.js$/.test(path)
    )
      return route.fulfill({ path: join(folder, "dist", path) });
    if (path === "/api/versions/" + file.version + "/playback") {
      await throttle(Buffer.byteLength(JSON.stringify(copies)));
      return route.fulfill({ json: copies });
    }
    const [, , , id, , index] = path.split("/");
    const variant = variants.find((v) => v.copy.id === id);
    if (!variant) return route.abort();
    if (!index) {
      await throttle(Buffer.byteLength(JSON.stringify(variant.description)));
      return route.fulfill({ json: variant.description });
    }
    const body = variant.parts[Number(index)];
    await throttle(body.length);
    return route.fulfill({ body });
  });
  return copies;
}
/** @param {import("playwright").Browser} browser
 * @param {Awaited<ReturnType<typeof encode>>[]} variants */
async function run(browser, variants, mode) {
  const page = await browser.newPage();
  const copies = await serveVariants(page, variants, mode);
  page.on("pageerror", (error) => process.stderr.write(error.stack + "\n"));
  await page.goto(origin + "/scripts/adaptive.html");
  await page.evaluate(
    (args) => window.mount(...args),
    [file, copies, process.env.DASH === "1"],
  );
  if (process.env.DASH === "1") {
    await page
      .getByText("DASH", { exact: true })
      .or(page.getByRole("alert"))
      .first()
      .waitFor();
    assert.equal(
      await page.getByText("DASH", { exact: true }).count(),
      1,
      await page.locator("body").innerText(),
    );
  }
  if (mode === "fixed") await page.locator("select").selectOption(copies[1].id);
  if (mode === "seek") {
    await checkManual(page, copies);
    await page.close();
    return undefined;
  }
  const cdp = await page.context().newCDPSession(page);
  let heap = 0,
    backing = 0;
  const deadline = performance.now() + 120000;
  while (performance.now() < deadline) {
    const { usedSize, backingStorageSize } = await cdp.send(
      "Runtime.getHeapUsage",
    );
    heap = Math.max(heap, usedSize);
    backing = Math.max(backing, backingStorageSize);
    const result = z
      .looseObject({
        heights: z.array(z.number()),
        offsets: z.array(z.number()),
        maxJump: z.number(),
        end: z.number(),
        startupMs: z.number(),
        stalls: z.number(),
        stallMs: z.number(),
      })
      .optional()
      .parse(await page.evaluate(() => window.result));
    if (result) {
      assert.equal(
        await page.locator("select").inputValue(),
        mode === "fixed" ? copies[1].id : "auto",
      );
      await page.close();
      return { ...result, heap, backing };
    }
    if (await page.locator('[role="alert"]').count())
      throw Error("Playback failed");
    await delay(250);
  }
  throw Error(
    "Playback timeout " +
      (await page.evaluate(
        () =>
          document.body.innerText +
          " " +
          document.querySelector("video")?.currentTime,
      )),
  );
}

/** @param {import("playwright").Page} page */
async function checkManual(page, copies) {
  const select = page.locator("select");
  await select.selectOption(copies[0].id);
  await page.waitForFunction(
    () => document.querySelector("video")?.videoHeight === 360,
  );
  await page.locator("video").evaluate((v) => {
    v.pause();
    v.currentTime = 5.25;
  });
  await page.waitForFunction(() => !document.querySelector("video").seeking);
  await select.selectOption(copies[1].id);
  await page.waitForFunction(
    () =>
      document.querySelector("video").videoHeight === 720 &&
      !document.querySelector("video").seeking,
  );
  const { paused, time } = await page.locator("video").evaluate(() => {
    const video = document.querySelector("video");
    return { paused: video.paused, time: video.currentTime };
  });
  assert(paused && Math.abs(time - 5.25) < 0.15);
  assert.equal(await select.inputValue(), copies[1].id);
  await select.selectOption("auto");
  assert.equal(await select.inputValue(), "auto");
}

try {
  const variants = [await encode(360, 320), await encode(720, 1400)];
  await build({
    configFile: false,
    envFile: false,
    logLevel: "error",
    oxc: { jsx: { runtime: "automatic" } },
    build: {
      outDir: join(folder, "dist"),
      rolldownOptions: { input: "scripts/adaptive.html" },
    },
  });
  const browser = await chromium.launch({
    channel: "chrome",
    args: ["--autoplay-policy=no-user-gesture-required"],
  });
  try {
    const [fixed, auto] = await Promise.all([
      run(browser, variants, "fixed"),
      run(browser, variants, "auto"),
    ]);
    process.stdout.write(
      JSON.stringify({ chrome: browser.version(), fixed, auto }) + "\n",
    );
    assert.deepEqual(fixed.heights, [720]);
    assert(auto.heights.includes(360) && auto.heights.includes(720));
    for (const result of [auto, fixed]) {
      assert(
        result.offsets.length >= 28 &&
          result.offsets.every((ms) => Math.abs(ms) <= 150),
        "A/V marker drift",
      );
      assert(
        result.maxJump < 0.75 && Math.abs(result.end - 64) < 0.25,
        "playhead discontinuity",
      );
      assert(
        result.startupMs < 8000 && result.stalls <= 5 && result.stallMs < 20000,
        "excessive startup or rebuffering",
      );
    }
    assert(
      auto.stallMs < 6000 && auto.stallMs < fixed.stallMs,
      "adaptive stall budget",
    );
    await run(browser, variants, "seek");
  } finally {
    await browser.close();
  }
} finally {
  await rm(folder, { recursive: true, force: true });
}
