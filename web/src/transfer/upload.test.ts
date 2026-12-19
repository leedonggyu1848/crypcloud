import { sha } from "../shared/binary";
import { expect, test, vi } from "vitest";
import { ApiError, setCsrf } from "../api/http";
import { upload } from "./upload";
import {
  begin,
  cancel as cancelUpload,
  commit,
  uploadProgress,
} from "../api/generated/client";
import { put } from "./parts";
vi.mock("../api/generated/client", () => ({
  begin: vi.fn(),
  uploadProgress: vi.fn(),
  commit: vi.fn(),
  cancel: vi.fn(async () => {}),
  getUploadUrl: () => "/part",
}));
vi.mock("./parts", () => ({ CHUNK: 2, put: vi.fn() }));

function setup(locks: boolean) {
  vi.clearAllMocks();
  setCsrf("token", "member");
  const values: Record<string, string> = {};
  vi.stubGlobal(
    "localStorage",
    Object.assign(values, {
      getItem: (key: string) => values[key] ?? null,
      setItem: (key: string, value: string) => {
        values[key] = value;
      },
      removeItem: (key: string) => {
        delete values[key];
      },
    }),
  );
  vi.stubGlobal("navigator", {
    locks: locks
      ? {
          request: (
            _key: string,
            _opts: unknown,
            run: (lock: unknown) => Promise<string>,
          ) => run({}),
        }
      : undefined,
  });
  return () =>
    Object.keys(values).filter((key) => key.startsWith("crypcloud:pending:"));
}

test("part conflict resumes the same ticket, commit conflict discards it", async () => {
  const pending = setup(true);
  const version = crypto.randomUUID();
  vi.mocked(begin).mockResolvedValue({ id: version });
  const hint = vi.fn();
  const file = new File(["abcd"], "file");
  const send = () =>
    upload({
      file,
      secure: false,
      signal: new AbortController().signal,
      progress: vi.fn(),
      vaultId: "vault",
      onResumable: hint,
    });
  vi.mocked(put)
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new ApiError(409));
  await expect(send()).rejects.toMatchObject({ status: 409 });
  expect(pending()).toHaveLength(1);
  expect(hint).toHaveBeenCalledOnce();
  expect(cancelUpload).not.toHaveBeenCalled();
  expect(commit).not.toHaveBeenCalled();

  vi.mocked(uploadProgress).mockResolvedValueOnce({
    completed: 1,
    published: false,
  });
  vi.mocked(commit).mockRejectedValueOnce(new ApiError(409));
  vi.mocked(cancelUpload).mockRejectedValueOnce(new ApiError(409));
  await expect(send()).rejects.toMatchObject({ status: 409 });
  expect(begin).toHaveBeenCalledOnce();
  expect(uploadProgress).toHaveBeenCalledWith(version, expect.anything());
  expect(put).toHaveBeenCalledTimes(3);
  expect(commit).toHaveBeenCalledWith(
    version,
    expect.anything(),
    expect.anything(),
  );
  expect(cancelUpload).toHaveBeenCalledWith(version);
  expect(pending()).toHaveLength(0);
  expect(hint).toHaveBeenCalledOnce();
});

test.each([
  { locks: false, cancel: false, expected: 0 },
  { locks: true, cancel: false, expected: 1 },
  { locks: true, cancel: true, expected: 0 },
])(
  "resume hint with locks=$locks, cancellation=$cancel",
  async ({ locks, cancel, expected }) => {
    const values = setup(locks);
    const controller = new AbortController();
    vi.mocked(begin).mockResolvedValue({ id: crypto.randomUUID() });
    vi.mocked(commit).mockImplementationOnce(async () => {
      if (cancel) controller.abort();
      controller.signal.throwIfAborted();
      throw TypeError("offline");
    });
    const resume = vi.fn();
    await expect(
      upload({
        file: new File(["abcd"], "file"),
        secure: false,
        signal: controller.signal,
        progress: vi.fn(),
        vaultId: "vault",
        onResumable: resume,
      }),
    ).rejects.toThrow();
    expect(values()).toHaveLength(expected);
    expect(resume).toHaveBeenCalledTimes(expected);
  },
);

test("checks the selected revision again before committing an upload", async () => {
  setup(false);
  vi.mocked(begin).mockResolvedValue({ id: crypto.randomUUID() });
  const confirm = vi.fn(async () => {
    throw Error("selection changed");
  });
  await expect(
    upload({
      file: new File(["ab"], "file"),
      secure: false,
      signal: new AbortController().signal,
      progress: vi.fn(),
      vaultId: "vault",
      beforeCommit: confirm,
    }),
  ).rejects.toThrow("selection changed");
  expect(confirm).toHaveBeenCalledOnce();
  expect(commit).not.toHaveBeenCalled();
});

test("plain retries send the same snapshot used for hashing, not a file-backed slice", async () => {
  setup(false);
  vi.mocked(begin).mockResolvedValue({ id: crypto.randomUUID() });
  const file = new File(["ab"], "plain");
  const slice = file.slice();
  vi.spyOn(file, "slice").mockReturnValue(slice);
  const read = vi.spyOn(slice, "arrayBuffer");
  vi.mocked(put)
    .mockRejectedValueOnce(TypeError("offline"))
    .mockResolvedValueOnce(undefined);
  await upload({
    file,
    secure: false,
    signal: new AbortController().signal,
    progress: vi.fn(),
    vaultId: "vault",
  });
  expect(read).toHaveBeenCalledOnce();
  const calls = vi.mocked(put).mock.calls;
  const [, body, , , digest] = calls[0]!;
  const retry = calls[1]![1];
  expect(body).not.toBe(slice);
  expect(retry).toBe(body);
  expect(digest).toBe(await sha(await new Response(body).arrayBuffer()));
});
