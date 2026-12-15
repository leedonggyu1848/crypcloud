import { z } from "zod";
import { keys } from "./keys";
import { manifestSchema, type Item } from "../api/schemas";
import { paddedSize } from "./padding";

export const binaryMime = "application/octet-stream";
const infoSchema = z
  .object({
    padding: z.literal(1),
    size: z.int().nonnegative(),
    mime: z
      .string()
      .min(1)
      .max(150)
      .regex(/^[ -~]+$/),
  })
  .strict();

// m2.{sealed header}.{sealed key plan}; the list carries only the sealed header.
const paddedPrefix = "m2.";
const headerBytes = 384;
// keys().seal output for headerBytes: Base64(32-byte salt).Base64(ciphertext and tag).
const sealedHeaderLength = 581;
const separatorAt = paddedPrefix.length + sealedHeaderLength;

// Printable ASCII makes JSON character and byte counts identical.
function header(info: z.infer<typeof infoSchema>) {
  return JSON.stringify(infoSchema.parse(info)).padEnd(headerBytes);
}

function joinPadded(info: string, body: string) {
  if (info.length !== sealedHeaderLength) throw Error("잘못된 파일 정보");
  return paddedPrefix + info + "." + body;
}

export function splitPadded(manifest: string) {
  if (!manifest.startsWith(paddedPrefix) || manifest[separatorAt] !== ".")
    throw Error("파일 정보 불일치");
  return {
    info: manifest.slice(paddedPrefix.length, separatorAt),
    body: manifest.slice(separatorAt + 1),
  };
}

export function uploadInfo(file: File, secure: boolean) {
  const mime = file.type || binaryMime;
  if (!secure) return { mime, size: file.size };
  if (!infoSchema.safeParse({ padding: 1, size: file.size, mime }).success)
    throw Error("지원되지 않는 파일 정보입니다.");
  return { mime: binaryMime, size: paddedSize(file.size) };
}

export async function sealManifest(
  version: string,
  size: number,
  mime: string,
  text: string,
) {
  const info = await keys().seal(
    "info/2/" + version,
    header({ padding: 1, size, mime }),
  );
  const body = await keys().seal(
    "manifest/2/" + version + "/" + info,
    text.padEnd(Math.ceil(text.length / 512) * 512),
  );
  return joinPadded(info, body);
}

export async function openInfo(
  version: string,
  storedSize: number,
  sealed: string,
) {
  if (sealed.length !== sealedHeaderLength) throw Error("잘못된 파일 정보");
  const text = await keys().open("info/2/" + version, sealed);
  const parsed = infoSchema.safeParse(JSON.parse(text));
  if (
    !parsed.success ||
    header(parsed.data) !== text ||
    paddedSize(parsed.data.size) !== storedSize
  )
    throw Error("파일 정보 불일치");
  const { mime, size } = parsed.data;
  return { mime, size };
}

export async function openManifest(item: Item, manifest: string) {
  const { version, mode, sealedInfo } = item;
  const stored = item.storedSize ?? item.size;
  if (mode === "ENCRYPTED" && manifest.startsWith(paddedPrefix)) {
    const { info, body } = splitPadded(manifest);
    if (sealedInfo !== info) throw Error("파일 정보 불일치");
    return openPadded(version, stored, info, body);
  }
  return openLegacy(item, manifest, stored);
}

async function openLegacy(
  { version, mode, sealedInfo }: Item,
  manifest: string,
  stored: number,
) {
  const text =
    mode === "ENCRYPTED"
      ? await keys().open("manifest/" + version, manifest)
      : manifest;
  const meta = manifestSchema.parse(JSON.parse(text));
  if (
    sealedInfo != null ||
    meta.version !== version ||
    meta.mode !== mode ||
    meta.size !== stored
  )
    throw Error("파일 정보 불일치");
  return meta;
}

async function openPadded(
  version: string,
  stored: number,
  info: string,
  body: string,
) {
  const fields = await openInfo(version, stored, info);
  const text = await keys().open("manifest/2/" + version + "/" + info, body);
  const plan = manifestSchema
    .pick({ salt: true, ranges: true })
    .strict()
    .parse(JSON.parse(text));
  const canonical = JSON.stringify(plan);
  if (text !== canonical.padEnd(Math.ceil(canonical.length / 512) * 512))
    throw Error("잘못된 매니페스트 패딩");
  return { version, mode: "ENCRYPTED" as const, ...fields, ...plan };
}
