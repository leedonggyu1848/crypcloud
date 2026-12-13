import { expect, test, vi } from "vitest";
import { setCsrf } from "../api/http";
import { upload } from "./upload";
import { begin, commit } from "../api/generated/client";
vi.mock("../api/generated/client", () => ({
  begin: vi.fn(),
  commit: vi.fn(),
  cancel: vi.fn(async () => {}),
  getUploadUrl: () => "/part",
}));
vi.mock("./parts", () => ({ CHUNK: 2, put: vi.fn() }));

test.each([
  { locks: false, cancel: false, expected: 0 },
  { locks: true, cancel: false, expected: 1 },
  { locks: true, cancel: true, expected: 0 },
])(
  "resume hint with locks=$locks, cancellation=$cancel",
  async ({ locks, cancel, expected }) => {
    setCsrf("token", "member");
    const controller = new AbortController();
    const values = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => values.get(key),
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    });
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
    vi.mocked(begin).mockResolvedValue({ id: crypto.randomUUID() });
    vi.mocked(commit).mockImplementationOnce(async () => {
      if (cancel) controller.abort();
      controller.signal.throwIfAborted();
      throw TypeError("offline");
    });
    const resume = vi.fn();
    await expect(
      upload(
        new File(["abcd"], "file"),
        undefined,
        false,
        controller.signal,
        vi.fn(),
        "vault",
        undefined,
        resume,
      ),
    ).rejects.toThrow();
    expect(values.size).toBe(expected);
    expect(resume).toHaveBeenCalledTimes(expected);
  },
);
