import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createCipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { keySchema, snapshotSchema } from "../src/api/schemas.ts";

test.use({ channel: "chrome" });
const origin = process.env.E2E_ORIGIN!;
const ticket = z.object({ id: z.uuid() });

function fixtureCipher(key: { secret: string; vault: string }) {
  return function encrypt(
    value: Buffer,
    scope: string,
    salt: Buffer,
    index?: number,
  ) {
    const material = hkdfSync(
      "sha256",
      Buffer.from(key.secret, "base64"),
      salt,
      "CrypCloud/v1/" + key.vault + "/" + scope,
      32,
    );
    const iv = Buffer.alloc(12);
    if (index !== undefined) iv.writeUInt32BE(index, 8);
    const cipher = createCipheriv("aes-256-gcm", material, iv);
    cipher.setAAD(
      Buffer.from(
        JSON.stringify([
          key.vault,
          index === undefined ? scope : scope + "/" + index,
        ]),
      ),
    );
    return Buffer.concat([
      cipher.update(value),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
  };
}

async function setup(page: Page) {
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  const password = randomBytes(16).toString("hex");
  const name = "stream-" + randomBytes(5).toString("hex");
  await page.goto(origin);
  await click("회원가입");
  await page.fill("[name=username]", name.toUpperCase());
  await page.fill("[name=password]", password);
  await page.fill("[name=confirm]", password);
  await click("가입하기");
  await expect(page.locator("[name=username]")).toHaveValue(name);
  await page.fill("[name=password]", password);
  await click("로그인");
  await page.click('[title="키 관리"]');
  const download = page.waitForEvent("download");
  await click("키 생성");
  const path = await (await download).path();
  const key = keySchema.parse(JSON.parse((await readFile(path)).toString()));
  if (key.format !== 1) throw Error("Expected ephemeral test key");
  const chooser = page.locator("input[type=file]");
  await chooser.setInputFiles(path);
  await expect(page.locator('[title="키 잠금"]')).toBeVisible();
  await click("업로드");
  await chooser.setInputFiles({
    name: "movie.mp4",
    mimeType: "video/mp4",
    buffer: Buffer.from("source"),
  });
  await click("1개 업로드");
  await expect(
    page.getByText("movie.mp4", { exact: true }).first(),
  ).toBeVisible();
  const api = origin + "/api";
  const file = snapshotSchema.parse(
    await (await page.request.get(api + "/library")).json(),
  ).files[0]!;
  const { csrf } = z
    .object({ csrf: z.string() })
    .parse(await (await page.request.get(api + "/session")).json());
  const headers = { "X-CSRF-TOKEN": csrf };
  async function post(url: string, data?: unknown) {
    const result = await page.request.post(api + url, { headers, data });
    expect(result.status()).toBe(200);
    return result;
  }
  const encrypt = fixtureCipher(key);
  async function publish(height: number, folder: string) {
    const source = file.version;
    const { id } = ticket.parse(
      await (
        await post("/versions/" + source + "/playback?count=4&height=" + height)
      ).json(),
    );
    const base = `rendition/${source}/${height}/${id}`;
    const salt = randomBytes(32);
    for (let i = 0; i < 4; i++) {
      const raw = await readFile(
        folder + "/" + (i === 0 ? "init.mp4" : i - 1 + ".m4s"),
      );
      const data = encrypt(raw, base + "/parts", salt, i);
      const result = await page.request.put(
        api + "/uploads/" + id + "/parts/" + i,
        {
          data,
          headers: {
            ...headers,
            "Content-Type": "application/octet-stream",
            "X-SHA256": createHash("sha256").update(data).digest("hex"),
          },
        },
      );
      expect(result.status()).toBe(200);
    }
    const meta = JSON.stringify({
      id,
      source,
      height,
      salt: salt.toString("base64"),
      durations: [4, 4, 4],
    });
    const seal = randomBytes(32);
    await post("/uploads/" + id + "/commit", {
      manifest:
        seal.toString("base64") +
        "." +
        encrypt(Buffer.from(meta), base + "/manifest", seal).toString("base64"),
    });
    return id;
  }
  async function replace() {
    const { id } = ticket.parse(
      await (
        await post("/uploads", {
          replace: file.id,
          revision: file.revision,
          name: "new.txt",
          mode: "PLAIN",
          size: 0,
          mime: "text/plain",
        })
      ).json(),
    );
    await post("/uploads/" + id + "/commit", { manifest: "new" });
  }
  return { publish, replace, click };
}

function encodeFixture(height: number, folder: string) {
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      `testsrc2=size=${(height * 16) / 9}x${height}:rate=24`,
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=48000",
      "-t",
      "12",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-g",
      "96",
      "-c:a",
      "aac",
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
}

test("switch authenticated qualities at the playhead and stop after replacement", async ({
  page,
}, info) => {
  test.skip(!process.env.E2E_VIDEO, "Needs local ffmpeg");
  test.setTimeout(60000);
  if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin))
    throw Error("Use isolated localhost");
  const { publish, replace, click } = await setup(page);
  const ids: string[] = [];
  for (const height of [360, 720]) {
    const folder = info.outputPath();
    encodeFixture(height, folder);
    ids.push(await publish(height, folder));
  }
  const open = async () => {
    await page.getByText("movie.mp4", { exact: true }).first().click();
    await click("재생");
  };
  await open();
  const quality = page.getByRole("combobox", { name: "화질" });
  const player = page.locator(".video-player > video");
  const height = () =>
    player.evaluate((video: HTMLVideoElement) => video.videoHeight);
  const time = () =>
    player.evaluate((video: HTMLVideoElement) => video.currentTime);
  await expect.poll(height).toBe(360);
  await player.evaluate((video: HTMLVideoElement) => {
    video.pause();
    video.currentTime = 5.25;
  });
  await expect.poll(time).toBeCloseTo(5.25, 1);
  await quality.selectOption(ids[1]!);
  await expect.poll(height).toBe(720);
  await expect.poll(time).toBeCloseTo(5.25, 1);
  expect(await player.evaluate((video: HTMLVideoElement) => video.paused)).toBe(
    true,
  );
  await click("재생");
  await expect.poll(time).toBeGreaterThan(5.5);
  await quality.selectOption(ids[0]!);
  await expect.poll(height).toBe(360);
  await expect.poll(time).toBeGreaterThan(5.6);
  expect(await player.evaluate((video: HTMLVideoElement) => video.paused)).toBe(
    false,
  );
  const alternate = "**/versions/" + ids[1] + "/parts/0";
  await page.route(alternate, (r) => r.fulfill({ body: "bad" }));
  await quality.selectOption(ids[1]!);
  await expect(page.getByText("720p 사용 불가", { exact: true })).toBeVisible();
  await expect(quality).toHaveValue(ids[0]!);
  expect(await height()).toBe(360);
  await page.unroute(alternate);
  await page.keyboard.press("Escape");
  const broken = "**/versions/" + ids[0] + "/parts/0";
  await page.route(broken, (r) => r.fulfill({ body: "bad" }));
  await open();
  await expect.poll(height).toBe(720);
  await expect(page.getByText("360p 사용 불가", { exact: true })).toBeVisible();
  await replace();
  await expect(player).toHaveCount(0, { timeout: 8000 });
  for (const id of ids)
    expect(
      (
        await page.request.get(origin + "/api/versions/" + id + "/parts/1")
      ).status(),
    ).toBe(404);
});
