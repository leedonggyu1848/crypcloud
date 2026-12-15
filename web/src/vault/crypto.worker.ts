import { renditionScopes, type RenditionContext } from "./rendition";
import { keySchema } from "../api/schemas";
import { packName, unpackName } from "./padding";
import { expose, transfer } from "comlink";

const subtle = crypto.subtle;
const utf8 = new TextEncoder();
const decode = (value: string) =>
  Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
function encode(bytes: Uint8Array) {
  let text = "";
  for (let offset = 0; offset < bytes.length; offset += 8192)
    text += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  return btoa(text);
}
let root: CryptoKey | undefined;
let vault = "";
let lastPartKey:
  { scope: string; salt: string; key: Promise<CryptoKey> } | undefined;
function partKey(scope: string, salt: string) {
  if (lastPartKey?.scope !== scope || lastPartKey.salt !== salt)
    lastPartKey = {
      scope,
      salt,
      key: derive(scope, decode(salt)),
    };
  return lastPartKey.key;
}

async function derive(scope: string, salt: Uint8Array<ArrayBuffer>) {
  if (!root) throw Error("먼저 키 파일로 잠금을 해제하세요.");
  return subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt,
      info: utf8.encode("CrypCloud/v1/" + vault + "/" + scope),
    },
    root,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function crypt(
  action: "encrypt" | "decrypt",
  context: string,
  key: CryptoKey,
  iv: Uint8Array<ArrayBuffer>,
  input: ArrayBuffer,
) {
  return subtle[action](
    {
      name: "AES-GCM",
      iv,
      additionalData: utf8.encode(JSON.stringify([vault, context])),
    },
    key,
    input,
  );
}

async function wrappingKey(password: string, salt: string) {
  const key = await subtle.importKey(
    "raw",
    utf8.encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", iterations: 600000, salt: decode(salt) },
    key,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

function displayScope(file: string, source: number | string) {
  const purpose = typeof source === "number" ? "revision" : "upload";
  return "6/file/" + file + "/" + purpose + "/" + source;
}

const worker = {
  async generate(id: string, password: string) {
    const secret = crypto.getRandomValues(new Uint8Array(32));
    if (!password)
      return JSON.stringify({ format: 1, vault: id, secret: encode(secret) });
    if (password.length < 12)
      throw Error("키 파일 비밀번호는 12자 이상으로 설정하세요.");
    const salt = encode(crypto.getRandomValues(new Uint8Array(32)));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const wrapped = await subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: utf8.encode(id) },
      await wrappingKey(password, salt),
      secret,
    );
    return JSON.stringify({
      format: 2,
      vault: id,
      salt,
      iv: encode(iv),
      wrapped: encode(new Uint8Array(wrapped)),
    });
  },
  async unlock(
    file: File,
    id: string,
    check: string | undefined,
    password: string,
  ) {
    lastPartKey = undefined;
    root = undefined;
    const data = keySchema.parse(JSON.parse(await file.text()));
    if (data.vault !== id || ![1, 2].includes(data.format))
      throw Error("저장소에 맞는 키를 선택하세요.");
    let secret: Uint8Array<ArrayBuffer>;
    if (data.format === 2) {
      try {
        secret = new Uint8Array(
          await subtle.decrypt(
            {
              name: "AES-GCM",
              iv: decode(data.iv),
              additionalData: utf8.encode(id),
            },
            await wrappingKey(password, data.salt),
            decode(data.wrapped),
          ),
        );
      } catch {
        throw Error("키 파일 또는 키 파일 비밀번호를 확인하세요.");
      }
    } else secret = decode(data.secret);
    if (secret.length !== 32) throw Error("올바른 키 파일이 아닙니다.");
    vault = id;
    root = await subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
    secret.fill(0);
    if (!check) return worker.seal("check", id);
    try {
      if ((await worker.open("check", check)) !== id) throw Error();
      return check;
    } catch {
      root = undefined;
      throw Object.assign(Error("키를 확인할 수 없습니다."), {
        name: "KeyMismatchError",
      });
    }
  },
  async sealFolder(value: string) {
    const id = crypto.randomUUID();
    const scope = "6/folder/" + id;
    const salt = crypto.getRandomValues(new Uint8Array(32));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const result = await crypt(
      "encrypt",
      scope,
      await derive(scope, salt),
      iv,
      utf8.encode(value).buffer,
    );
    return [
      "f1",
      id,
      encode(salt),
      encode(iv),
      encode(new Uint8Array(result)),
    ].join(".");
  },
  async openFolder(value: string) {
    const [format, id, salt, iv, body, extra] = value.split(".");
    if (format !== "f1" || !id || !salt || !iv || !body || extra !== undefined)
      throw Error("잘못된 폴더명");
    const scope = "6/folder/" + id;
    const result = await crypt(
      "decrypt",
      scope,
      await derive(scope, decode(salt)),
      decode(iv),
      decode(body).buffer,
    );
    return new TextDecoder("utf-8", { fatal: true }).decode(result);
  },
  async seal(scope: string, value: string) {
    const salt = crypto.getRandomValues(new Uint8Array(32));
    const ciphertext = await crypt(
      "encrypt",
      scope,
      await derive(scope, salt),
      new Uint8Array(12),
      utf8.encode(value).buffer,
    );
    return encode(salt) + "." + encode(new Uint8Array(ciphertext));
  },
  async open(scope: string, value: string) {
    const [salt, ciphertext, extra] = value.split(".");
    if (!salt || !ciphertext || extra !== undefined)
      throw Error("잘못된 암호문");
    const result = await crypt(
      "decrypt",
      scope,
      await derive(scope, decode(salt)),
      new Uint8Array(12),
      decode(ciphertext).buffer,
    );
    return new TextDecoder().decode(result);
  },
  async sealDisplay(file: string, source: number | string, name: string) {
    const scope = "2/" + displayScope(file, source);
    const salt = crypto.getRandomValues(new Uint8Array(32));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypt(
      "encrypt",
      scope,
      await derive(scope, salt),
      iv,
      packName(name),
    );
    const prefix = typeof source === "number" ? "d2" : "u2." + source;
    return [
      prefix,
      encode(salt),
      encode(iv),
      encode(new Uint8Array(ciphertext)),
    ].join(".");
  },
  async openDisplay(file: string, revision: number, value: string) {
    const fields = value.split(".");
    const format = fields.shift()!;
    if (!/^[ud][12]$/.test(format)) throw Error("잘못된 표시 정보");
    const padded = format.endsWith("2");
    const source = format.startsWith("u") ? fields.shift() : revision;
    const [salt, iv, ciphertext] = fields;
    if (!source || fields.length !== 3 || !salt || !iv || !ciphertext)
      throw Error("잘못된 표시 정보");
    const scope = (padded ? "2/" : "") + displayScope(file, source);
    const bytes = await crypt(
      "decrypt",
      scope,
      await derive(scope, decode(salt)),
      decode(iv),
      decode(ciphertext).buffer,
    );
    return padded ? unpackName(bytes) : new TextDecoder().decode(bytes);
  },
  async part(
    action: "encrypt" | "decrypt",
    version: string | RenditionContext,
    salt: string,
    index: number,
    data: ArrayBuffer,
  ) {
    const scope =
      typeof version === "string"
        ? "original/" + version
        : renditionScopes(version).parts;
    const iv = new Uint8Array(12);
    new DataView(iv.buffer).setBigUint64(4, BigInt(index));
    const result = await crypt(
      action,
      scope + "/" + index,
      await partKey(scope, salt),
      iv,
      data,
    );
    return transfer(result, [result]);
  },
};
export type KeyWorker = typeof worker;
expose(worker);
