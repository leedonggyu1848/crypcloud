import { expose } from "comlink";

const subtle = crypto.subtle;
const utf8 = new TextEncoder();
const decode = (value: string) =>
  Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
let root: CryptoKey | undefined;
let vault = "";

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

const worker = {
  generate(id: string) {
    return JSON.stringify({
      format: 1,
      vault: id,
      secret: encode(crypto.getRandomValues(new Uint8Array(32))),
    });
  },
  async unlock(text: string, id: string, check?: string) {
    const data = JSON.parse(text);
    if (
      data.format !== 1 ||
      data.vault !== id ||
      decode(data.secret).length !== 32
    )
      throw Error("저장소에 맞는 키를 선택하세요.");
    vault = id;
    root = await subtle.importKey("raw", decode(data.secret), "HKDF", false, [
      "deriveKey",
    ]);
    if (!check) return worker.seal("check", id);
    try {
      if ((await worker.open("check", check)) !== id) throw Error();
      return check;
    } catch {
      root = undefined;
      throw Error("키를 확인할 수 없습니다.");
    }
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
    const [salt, ciphertext] = value.split(".");
    const result = await crypt(
      "decrypt",
      scope,
      await derive(scope, decode(salt)),
      new Uint8Array(12),
      decode(ciphertext).buffer,
    );
    return new TextDecoder().decode(result);
  },
  async part(
    action: "encrypt" | "decrypt",
    version: string,
    salt: string,
    index: number,
    data: ArrayBuffer,
  ) {
    const iv = new Uint8Array(12);
    new DataView(iv.buffer).setBigUint64(4, BigInt(index));
    return crypt(
      action,
      "original/" + version + "/" + index,
      await derive("original/" + version, decode(salt)),
      iv,
      data,
    );
  },
};
export type KeyWorker = typeof worker;
expose(worker);
