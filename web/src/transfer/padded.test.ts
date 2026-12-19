import { beforeAll, expect, test, vi } from "vitest";
import { setCsrf } from "../api/http";
import {
  begin,
  commit,
  describe,
  uploadProgress,
} from "../api/generated/client";
import type { KeyWorker } from "../vault/crypto.worker";
import { paddedSize } from "../vault/padding";
import { sha } from "../shared/binary";
import { upload } from "./upload";
import { originalBytes } from "./originalReader";
import { restore } from "./restore";
import { CHUNK } from "./parts";

const expose = vi.hoisted(() => vi.fn<(worker: KeyWorker) => void>());
let worker: KeyWorker;
vi.mock("comlink", () => ({ expose, transfer: (value: ArrayBuffer) => value }));
vi.mock("../vault/keys", () => ({ keys: () => worker }));
vi.mock("../api/generated/client", () => ({
  begin: vi.fn(),
  uploadProgress: vi.fn(),
  commit: vi.fn(),
  describe: vi.fn(),
  getUploadUrl: (_: string, i: number) => String(i),
  getPartUrl: (_: string, i: number) => String(i),
}));
const vault = crypto.randomUUID();
beforeAll(async () => {
  await import("../vault/crypto.worker");
  worker = expose.mock.calls[0]![0];
  await worker.unlock(
    new File([await worker.generate(vault, "")], "key"),
    vault,
    undefined,
    "",
  );
});
const signal = new AbortController().signal;

async function roundTrip(size: number) {
  const parts: ArrayBuffer[] = [];
  const id = crypto.randomUUID();
  const version = crypto.randomUUID();
  vi.mocked(begin).mockResolvedValue({ id: version, entryId: id });
  vi.stubGlobal("navigator", {});
  vi.stubGlobal("window", {});
  vi.stubGlobal("fetch", async (index: string, init: RequestInit) => {
    if (init.body instanceof Blob)
      parts[Number(index)] = await init.body.arrayBuffer();
    return new Response(parts[Number(index)]);
  });
  const mime = "image/png";
  const input = new Uint8Array(size).fill(71);
  const name = "이미지.png";
  await upload({
    file: new File([input], name, { type: mime }),
    secure: true,
    signal,
    progress: vi.fn(),
    vaultId: vault,
  });
  const { manifest, encryptedName } = vi.mocked(commit).mock.calls[0]![1];
  expect(await worker.openDisplay(id, 1, encryptedName!)).toBe(name);
  const item = {
    version,
    id,
    name,
    mode: "ENCRYPTED" as const,
    size: paddedSize(size),
    mime: "application/octet-stream",
    sealedInfo: manifest.slice(3, 584),
    folderId: null,
    revision: 1,
    thumbnail: false,
    modified: "today",
    trashed: null,
    playback: null,
    favorite: false,
  };
  const read = async () => {
    vi.mocked(describe).mockResolvedValue({
      manifest,
      digests: await Promise.all(parts.map(sha)),
    });
    return restore(item, signal, vi.fn(), true);
  };
  const result = await read();
  expect(result?.type).toBe(mime);
  expect(result?.size).toBe(size);
  expect(await sha(await result!.arrayBuffer())).toBe(await sha(input.buffer));
  expect(parts.reduce((sum, part) => sum + part.byteLength, 0)).toBe(
    item.size + 16 * parts.length,
  );
  return { parts, read, item };
}

test.each([0, 65535, 65536, 65537, CHUNK - 1, CHUNK, CHUNK + 1])(
  "verify encrypted round trip for %i bytes",
  async (size) => {
    const { parts, read } = await roundTrip(size);
    const bytes = new Uint8Array(parts[0]!);
    bytes[0] = bytes[0]! ^ 1;
    await expect(read()).rejects.toThrow();
  },
);

test("reject incorrect decrypted length and nonzero padding after authentication", async () => {
  const { read } = await roundTrip(1);
  const decrypt = vi.spyOn(worker, "part");
  try {
    decrypt.mockResolvedValueOnce(new ArrayBuffer(65535));
    await expect(read()).rejects.toThrow("파일 길이 불일치");
    const data = new Uint8Array(65536);
    data[1] = 1;
    decrypt.mockResolvedValueOnce(data.buffer);
    await expect(read()).rejects.toThrow("잘못된 파일 패딩");
  } finally {
    decrypt.mockRestore();
  }
});

test("encrypted ranges span chunks, exclude padding and stop after cancellation", async () => {
  const { item, parts } = await roundTrip(CHUNK + 3);
  const control = new AbortController();
  const source = await originalBytes(item, control.signal);
  expect(source.size).toBe(CHUNK + 3);
  expect(new Uint8Array(await source.read(CHUNK - 2, CHUNK + 3))).toEqual(
    new Uint8Array(5).fill(71),
  );
  await expect(source.read(CHUNK, CHUNK + 4)).rejects.toThrow();
  control.abort();
  await expect(source.read(0, 1)).rejects.toThrow();
  const damaged = await originalBytes(item, signal);
  const tail = new Uint8Array(parts[1]!);
  tail[0] = tail[0]! ^ 1;
  await expect(damaged.read(CHUNK, CHUNK + 1)).rejects.toThrow(
    "파일 조각 검증 실패",
  );
});

test("retry reuses ciphertext, resuming a failed part changes its salt", async () => {
  const version = crypto.randomUUID(),
    entryId = crypto.randomUUID();
  vi.mocked(begin).mockResolvedValue({ id: version, entryId });
  vi.mocked(uploadProgress).mockResolvedValue({
    completed: 1,
    published: false,
    entryId,
  });
  const storage: Record<string, string> = {};
  vi.stubGlobal(
    "localStorage",
    Object.assign(storage, {
      getItem: (key: string) => storage[key] ?? null,
      setItem: (key: string, value: string) => {
        storage[key] = value;
      },
      removeItem: (key: string) => {
        delete storage[key];
      },
    }),
  );
  vi.stubGlobal("navigator", {
    locks: {
      request: (
        _key: string,
        _opts: unknown,
        run: (lock: object) => Promise<string>,
      ) => run({}),
    },
  });
  const writes: Blob[] = [];
  vi.stubGlobal("fetch", async (index: string, init: RequestInit) => {
    if (!(init.body instanceof Blob)) throw Error("missing body");
    expect(new Headers(init.headers).get("X-SHA256")).toBe(
      await sha(await init.body.arrayBuffer()),
    );
    if (index === "1") {
      writes.push(init.body);
      if (writes.length <= 3) throw TypeError("offline");
    }
    return new Response();
  });
  const file = new File([new Uint8Array(CHUNK + 1)], "resume");
  const encrypt = vi.spyOn(worker, "part");
  const send = () =>
    upload({ file, secure: true, signal, progress: vi.fn(), vaultId: vault });
  setCsrf("csrf", "member");
  try {
    await expect(send()).rejects.toThrow("offline");
    expect(await send()).toBe(version);
    expect(writes).toHaveLength(4);
    expect(writes[0]).toBe(writes[1]);
    expect(writes[1]).toBe(writes[2]);
    expect(encrypt.mock.calls.map((call) => call[3])).toEqual([0, 1, 1]);
    const [first, failed, resumed] = encrypt.mock.calls;
    expect(first![2]).toBe(failed![2]);
    expect(resumed![2]).not.toBe(failed![2]);
    expect(await sha(await writes[3]!.arrayBuffer())).not.toBe(
      await sha(await writes[0]!.arrayBuffer()),
    );
  } finally {
    setCsrf("");
  }
});
