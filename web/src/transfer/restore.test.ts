import { expect, test, vi } from "vitest";
import * as original from "./originalReader";
import { restore, TEXT_LIMIT, textPreview } from "./restore";

test.each([
  ["image/png", true],
  ["image/webp", true],
  ["image/jpeg", true],
  ["image/avif", true],
  ["image/gif", true],
  ["ImAgE/PnG", true],
  ["image/svg+xml", false],
  ["image/jpg", false],
  ["image/png; charset=utf-8", false],
  ["text/plain", false],
  ["", false],
] as const)("preview of %s reads the full original: %s", async (mime, full) => {
  const first = new ArrayBuffer(TEXT_LIMIT + 1);
  const last = new ArrayBuffer(10);
  const size = first.byteLength + last.byteLength;
  const read = vi.fn(async (i: number) => (i === 0 ? first : last));
  vi.spyOn(original, "reader").mockResolvedValue({
    mime,
    size,
    count: 2,
    read,
  });
  const blob = await restore(
    {
      id: crypto.randomUUID(),
      version: crypto.randomUUID(),
      mode: "ENCRYPTED",
      mime: "application/octet-stream",
      size,
      name: "file.png",
      folderId: null,
      revision: 1,
      thumbnail: false,
      modified: "",
      trashed: null,
      favorite: false,
      playback: null,
    },
    new AbortController().signal,
    vi.fn(),
    true,
  );
  expect(read.mock.calls).toEqual(full ? [[0], [1]] : [[0]]);
  expect(blob?.size).toBe(full ? size : 100000);
  expect(blob?.type).toBe(mime.toLowerCase());
});

test.each([
  ["한", 1],
  ["한", 2],
  ["😀", 1],
  ["😀", 2],
  ["😀", 3],
] as const)(
  "preserve raw bytes including a partial %s after %i bytes",
  async (char, n) => {
    const prefix = "a".repeat(100000 - n);
    const blob = textPreview(
      new TextEncoder().encode(prefix + char).buffer,
      "text/plain",
    );
    expect(
      new TextDecoder().decode(await blob.arrayBuffer(), { stream: true }),
    ).toBe(prefix);
    expect(blob.size).toBe(TEXT_LIMIT);
  },
);
test("keep the last complete character at exactly the preview limit", async () => {
  const body = "a".repeat(99997) + "한";
  const blob = textPreview(
    new TextEncoder().encode(body).buffer,
    "application/json",
  );
  expect(blob.size).toBe(100000);
  expect(await blob.text()).toBe(body);
});
