import { verifyAacCopy } from "./audioPackets.ts";
import { expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { keySchema, snapshotSchema } from "../src/api/schemas.ts";
import { disposableOrigin } from "./origin.ts";

const ticket = z.object({ id: z.uuid() });

function fixtureCipher(key: { secret: string; vault: string }) {
  return function decrypt(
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
    const cipher = createDecipheriv("aes-256-gcm", material, iv);
    cipher.setAAD(
      Buffer.from(
        JSON.stringify([
          key.vault,
          index === undefined ? scope : scope + "/" + index,
        ]),
      ),
    );
    cipher.setAuthTag(value.subarray(-16));
    return Buffer.concat([
      cipher.update(value.subarray(0, -16)),
      cipher.final(),
    ]);
  };
}

export async function setup(page: Page, preferCopies = true) {
  const origin = disposableOrigin();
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
  if (preferCopies) {
    await click("동영상 설정");
    await page.getByLabel("기본 재생 화질").selectOption("auto");
    await page.keyboard.press("Escape");
  }
  return { click, decrypt: fixtureCipher(key) };
}

export async function upload(page: Page, path: string, failed = false) {
  await page.getByRole("button", { name: "업로드", exact: true }).click();
  await page.locator("input[type=file]").setInputFiles(path);
  await page.getByRole("switch").check();
  for (const height of [360, 720]) {
    const box = page.getByRole("checkbox", {
      name: new RegExp(height + "p · 예상"),
    });
    await expect(box).toBeEnabled({ timeout: 20000 });
    await box.check();
  }
  await expect(page.getByText(/1080p/)).toHaveCount(0);
  await page.getByRole("button", { name: "1개 업로드" }).click();
  await expect(page.getByLabel("업로드 진행률")).toBeHidden({ timeout: 90000 });
  await expect(page.getByRole("alert")).toContainText(
    failed ? "360p 실패 · 720p 완료" : "360p 완료 · 720p 완료",
  );
  const api = disposableOrigin() + "/api";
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
  expect(file).toMatchObject({
    mode: "ENCRYPTED",
    playback: null,
    hasRenditions: true,
    thumbnail: false,
  });
  const copies = z
    .array(
      z.object({
        id: z.uuid(),
        height: z.number(),
        size: z.number().positive(),
      }),
    )
    .parse(
      await (
        await page.request.get(api + "/versions/" + file.version + "/playback")
      ).json(),
    );
  expect(copies.map((copy) => copy.height)).toEqual(
    failed ? [720] : [360, 720],
  );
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
  async function remove(id: string) {
    const response = await page.request.delete(
      api + "/versions/" + id + "/playback",
      { headers },
    );
    expect(response.ok()).toBe(true);
  }
  return { copies, source: file.version, replace, remove };
}

export function encodeFixture(path: string, seconds = 10, audio = false) {
  execFileSync("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=1280x720:rate=30",
    ...(audio
      ? ["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000"]
      : []),
    "-t",
    String(seconds),
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-threads",
    "3",
    "-g",
    "150",
    ...(audio ? ["-c:a", "aac"] : []),
    "-movflags",
    "+faststart",
    path,
  ]);
}

export async function verifyTiming(
  page: Page,
  source: string,
  { id, height }: { id: string; height: number },
  decrypt: ReturnType<typeof fixtureCipher>,
  audio: Buffer | undefined,
) {
  const url = disposableOrigin() + "/api/versions/" + id;
  const scope = `rendition/${source}/${height}/${id}`;
  const { manifest } = z
    .object({ manifest: z.string() })
    .parse(await (await page.request.get(url)).json());
  const [seal, cipher] = manifest.split(".");
  const meta = z
    .object({
      id: z.uuid(),
      source: z.uuid(),
      height: z.number(),
      durations: z.array(z.number()),
      salt: z.string(),
    })
    .parse(
      JSON.parse(
        decrypt(
          Buffer.from(cipher!, "base64"),
          scope + "/manifest",
          Buffer.from(seal!, "base64"),
        ).toString(),
      ),
    );
  expect(meta).toMatchObject({ id, source, height, durations: [4, 4, 2] });
  async function part(i: number) {
    const bytes = await (await page.request.get(url + "/parts/" + i)).body();
    return decrypt(
      bytes,
      scope + "/parts",
      Buffer.from(meta.salt, "base64"),
      i,
    );
  }
  const init = await part(0);
  const offsets: number[] = [];
  const fragments = [init];
  for (const i of [1, 2, 3]) {
    const segment = await part(i);
    fragments.push(segment);
    const media = Buffer.concat([init, segment]);
    const { streams, packets } = probeMedia(media);
    expect(streams.map((track) => track.codec_name)).toEqual(
      audio ? ["h264", "aac"] : ["h264"],
    );
    expect(streams[0]!.height).toBe(height);
    const first = packets.find((packet) => packet.stream_index === 0)!;
    expect(first.flags).toContain("K");
    expect(first.pts_time).toBe((i - 1) * 4);
    if (!audio) continue;
    const offset = streams[1]!.start_time - first.pts_time;
    expect(Math.abs(offset)).toBeLessThan(1 / 30);
    offsets.push(offset);
  }
  if (audio) verifyAacCopy(audio, fragments);
  return offsets;
}

function probeMedia(media: Buffer) {
  const probe = execFileSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "stream=codec_name,start_time,height:packet=stream_index,flags,pts_time",
      "-of",
      "json",
      "-i",
      "pipe:0",
    ],
    { input: media },
  );
  return z
    .object({
      streams: z.array(
        z.object({
          codec_name: z.string(),
          start_time: z.coerce.number(),
          height: z.number().optional(),
        }),
      ),
      packets: z.array(
        z.object({
          stream_index: z.number(),
          flags: z.string(),
          pts_time: z.coerce.number(),
        }),
      ),
    })
    .parse(JSON.parse(probe.toString()));
}
