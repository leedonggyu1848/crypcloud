import { stepOf } from "../api/failureStep";
import { beforeEach, expect, test, vi } from "vitest";
import { sha } from "../shared/binary";
import { readPart, put } from "./parts";

const { decrypt } = vi.hoisted(() => ({ decrypt: vi.fn() }));
vi.mock("../vault/keys", () => ({ keys: () => ({ part: decrypt }) }));
const bytes = new Uint8Array([1, 2, 3]).buffer;
const source = {
  version: crypto.randomUUID(),
  digests: [await sha(bytes)],
  salt: "range-key",
  mode: "ENCRYPTED" as const,
};
const signal = new AbortController().signal;
const fetchPart = vi.fn(
  async (_url: string, _init: RequestInit) => new Response(bytes),
);

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchPart);
});

test("return verified plaintext without invoking the key worker", async () => {
  const data = await readPart({ ...source, mode: "PLAIN" }, 0, signal);
  expect(data).toEqual(bytes);
  expect(decrypt).not.toHaveBeenCalled();
  expect(fetchPart).toHaveBeenCalledWith(
    "/api/versions/" + source.version + "/parts/0",
    expect.objectContaining({ signal }),
  );
});

test("decrypt the verified bytes with the caller's range salt", async () => {
  const clear = new Uint8Array([4]).buffer;
  decrypt.mockResolvedValueOnce(clear);
  expect(await readPart(source, 0, signal)).toBe(clear);
  expect(decrypt).toHaveBeenCalledExactlyOnceWith(
    "decrypt",
    source.version,
    source.salt,
    0,
    bytes,
  );
});

test("do not decrypt missing, corrupt or cancelled parts", async () => {
  await expect(readPart(source, 1, signal)).rejects.toThrow("검증 정보 없음");
  expect(fetchPart).not.toHaveBeenCalled();
  await expect(
    readPart({ ...source, digests: ["bad"] }, 0, signal),
  ).rejects.toThrow("검증 실패");
  await expect(readPart(source, 0, AbortSignal.abort())).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(decrypt).not.toHaveBeenCalled();
});

test("upload the digest of the transmitted bytes", async () => {
  await put("/part", bytes, "image/webp", signal);
  const options = fetchPart.mock.calls[0]?.[1];
  expect(options?.method).toBe("PUT");
  expect(options?.body).toBe(bytes);
  const headers = new Headers(options?.headers);
  expect(headers.get("X-SHA256")).toBe(source.digests[0]);
  expect(headers.get("Content-Type")).toBe("image/webp");
});

test("original verification and decryption keep separate failure codes", async () => {
  expect(
    await readPart({ ...source, digests: ["invalid"] }, 0, signal).catch(
      stepOf,
    ),
  ).toBe("VERIFY_PART");
  decrypt.mockRejectedValueOnce(Error("private"));
  expect(await readPart(source, 0, signal).catch(stepOf)).toBe("DECRYPT");
});
