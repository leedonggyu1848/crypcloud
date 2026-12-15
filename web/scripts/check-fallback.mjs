// Native FFmpeg only generates the fixture and independently decodes the result.
// The actual conversion runs in the application's isolated browser worker.
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { createServer } from "vite";

const dir = await mkdtemp(join(tmpdir(), "fallback-"));
const path = join(dir, "input.mp4"),
  output = join(dir, "output.mp4");
const duration = 900;

function fixture() {
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=black:size=160x90:rate=30",
    "-f",
    "lavfi",
    "-i",
    "aevalsrc=if(between(mod(t\\,4)\\,0.2\\,0.3)\\,0.4*sin(2*PI*880*t)\\,0):s=44100",
    "-t",
    String(duration),
    "-vf",
    "drawbox=color=white:t=fill:enable='between(mod(n,120),6,8)'",
    "-c:v",
    "libx264",
    "-threads",
    "1",
    "-preset",
    "ultrafast",
    "-c:a",
    "aac",
    path,
  ]);
}

function verify() {
  const video = execFileSync("ffmpeg", [
    "-v",
    "error",
    "-i",
    output,
    "-an",
    "-vf",
    "scale=1:1",
    "-pix_fmt",
    "gray",
    "-f",
    "rawvideo",
    "-",
  ]);
  const audio = execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-i",
      output,
      "-vn",
      "-ac",
      "1",
      "-ar",
      "48000",
      "-f",
      "s16le",
      "-",
    ],
    { maxBuffer: 96 * 1024 * 1024 },
  );
  assert.equal(video.length, duration * 30);
  assert.ok(Math.abs(audio.length / 96000 - duration) < 0.05);
  const offsets = [];
  for (let start = 0; start < duration; start += 4) {
    const flash = video
      .subarray(start * 30, start * 30 + 20)
      .findIndex((v) => v > 180);
    assert.equal(flash, 6);
    let sample = 0;
    while (
      sample < 32000 &&
      Math.abs(audio.readInt16LE((start * 48000 + sample) * 2)) <= 800
    )
      sample++;
    const offset = sample / 48000 - flash / 30;
    assert.ok(Math.abs(offset) < 1 / 30);
    offsets.push(offset * 1000);
  }
  process.stdout.write(
    JSON.stringify({
      frames: video.length,
      cuts: offsets.length,
      minMs: Math.min(...offsets),
      maxMs: Math.max(...offsets),
    }) + "\n",
  );
}

async function convert() {
  const file = document.querySelector("input").files[0];
  const { inWorker } = await import("../src/media/segmentWorker.ts");
  const { runStream } = await import("../src/media/streamCopy.ts");
  const input = {
    size: file.size,
    read(start, end) {
      if (end - start > 4194304) throw Error("oversized range");
      return file.slice(start, end).arrayBuffer();
    },
  };
  const controller = new AbortController();
  const plan = await inWorker(input, controller.signal, (worker, local) =>
    worker.inspect(local, { maxHeight: 180, bitrate: 5000000 }),
  );
  if (!crossOriginIsolated || plan.problem || plan.bytes <= 512 * 1024 * 1024)
    throw Error("expected streaming fallback");
  // Collect only the small synthetic fixture for independent decoding.
  const parts = [];
  await inWorker(input, controller.signal, (worker, local) =>
    runStream(
      worker,
      local,
      input,
      plan,
      1,
      async (data, index) => {
        if (index !== parts.length) throw Error("unexpected fragment index");
        parts.push(data);
      },
      controller,
    ),
  );
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob(parts, { type: "video/mp4" }));
  link.download = "output.mp4";
  link.click();
}

const vite = await createServer({
  server: { host: "127.0.0.1", port: 0 },
  logLevel: "error",
});
try {
  fixture();
  await vite.listen();
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage();
    await page.route("**/probe", (r) =>
      r.fulfill({
        headers: {
          "Cross-Origin-Opener-Policy": "same-origin",
          "Cross-Origin-Embedder-Policy": "require-corp",
        },
        contentType: "text/html",
        body: "<input type=file>",
      }),
    );
    await page.goto(vite.resolvedUrls.local[0] + "probe");
    await page.locator("input").setInputFiles(path);
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 120000 }),
      page.evaluate(convert),
    ]);
    await download.saveAs(output);
  } finally {
    await browser.close();
  }
  verify();
} finally {
  await vite.close();
  await rm(dir, { recursive: true, force: true });
}
