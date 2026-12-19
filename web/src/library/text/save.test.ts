import { expect, test, vi } from "vitest";
import { ApiError } from "../../api/http";
import { editedFile, save, type SaveState } from "./save";
import type { Batch } from "../uploadQueue";
import { decodeText } from "./encoding";

const base = {
  version: "old",
  revision: 4,
  id: "entry",
  name: "opaque",
  display: "note.txt",
  folderId: "parent",
  mode: "ENCRYPTED" as const,
  mime: "text/plain",
  size: 4,
  thumbnail: false,
  modified: "",
  trashed: null,
  playback: null,
  favorite: true,
};
vi.mock("../indexSync", () => ({
  loadIndex: () =>
    Promise.resolve({ files: [{ ...base, revision: 5, version: "new" }] }),
}));
vi.mock("../observations", () => ({
  observeLibrary: (_scope: unknown, data: { files: unknown[] }) =>
    Promise.resolve({ ...data, names: new Map([[base.name, base.display]]) }),
}));
const signal = new AbortController().signal;
const file = new File(["test"], base.display);
function state(failure?: Error): SaveState {
  return {
    account: "owner",
    opened: true,
    data: {
      vaultId: "vault",
      folders: [],
      files: [],
      limit: 10,
      used: 0,
      keyCheck: null,
    },
    guard: vi.fn(),
    enqueue: vi.fn((batch: Batch) => batch.editor!.finish(failure)),
  };
}
test("replacement keeps original revision, version and protection", async () => {
  const ctx = state();
  expect(await save(ctx, base, file, signal, false)).toBeUndefined();
  expect(ctx.enqueue).toHaveBeenCalledWith(
    expect.objectContaining({
      item: base,
      folder: "parent",
      uploads: [{ file, secure: true, status: "pending" }],
    }),
  );
  await save(ctx, base, file, signal, true);
  expect(ctx.enqueue).toHaveBeenLastCalledWith(
    expect.objectContaining({
      item: undefined,
      folder: "parent",
      uploads: [{ file, secure: true, status: "pending" }],
    }),
  );
});
test("a conflict offers a verified target without retrying the write", async () => {
  const ctx = state(new ApiError(409));
  expect((await save(ctx, base, file, signal, false))?.latest).toMatchObject({
    version: "new",
    display: base.display,
    revision: 5,
  });
  expect(ctx.enqueue).toHaveBeenCalledTimes(1);
  await expect(
    save(state(new ApiError(403)), base, file, signal, false),
  ).rejects.toThrow();
});
test("editor limits apply to encoded bytes including line endings", async () => {
  const source = decodeText(new TextEncoder().encode("a\r\n"));
  await expect(
    editedFile("name", "text/plain", source, "가".repeat(33333)),
  ).rejects.toThrow("최대");
  expect(
    (await editedFile("name", "text/plain", source, "a".repeat(99998)))?.size,
  ).toBe(100000);
});
