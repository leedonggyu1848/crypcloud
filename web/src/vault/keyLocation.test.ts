import { expect, vi, it } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { loadLocation, readKeyFile, updateLocation } from "./keyLocation";

function handle(state: PermissionState, result: PermissionState) {
  return {
    queryPermission: vi.fn(async () => state),
    requestPermission: vi.fn(async () => result),
    getFile: vi.fn(async () => new File(["key"], "keyfile")),
  };
}

it("reads only with permission and does not prompt again if already granted", async () => {
  const current = handle("granted", "denied");
  await readKeyFile(current);
  expect(current.queryPermission).toHaveBeenCalledWith({ mode: "read" });
  expect(current.requestPermission).not.toHaveBeenCalled();
  const prompt = handle("prompt", "granted");
  await readKeyFile(prompt);
  expect(prompt.requestPermission).toHaveBeenCalledWith({ mode: "read" });
  expect(prompt.getFile).toHaveBeenCalledOnce();
});

it.each(["denied", "prompt"] as const)(
  "does not access a file after %s permission is refused",
  async (access) => {
    const file = handle(access, "denied");
    await expect(readKeyFile(file)).rejects.toThrow("권한");
    expect(file.getFile).not.toHaveBeenCalled();
    expect(file.requestPermission).toHaveBeenCalledTimes(
      access === "prompt" ? 1 : 0,
    );
  },
);

it("does not expose the path when a file disappears", async () => {
  const file = handle("granted", "granted");
  file.getFile.mockRejectedValueOnce(new Error("private/location.key"));
  await expect(readKeyFile(file)).rejects.toThrow("키 파일을 열 수 없습니다");
});

it("isolates records by account and vault and skips cancelled writes", async () => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  // The browser test exercises actual file handles. A cloneable built-in
  // lets fake-indexeddb model the storage key independently of the picker.
  vi.stubGlobal("FileSystemFileHandle", Date);
  const file = new Date();
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test stand-in described above.
  const fake = file as unknown as FileSystemFileHandle;
  await updateLocation("one", "a", {
    save: fake,
    signal: new AbortController().signal,
  });
  expect(await loadLocation("one", "a")).toEqual(file);
  expect(await loadLocation("two", "a")).toBeUndefined();
  expect(await loadLocation("one", "b")).toBeUndefined();
  await expect(
    updateLocation("one", "a", { save: fake, signal: AbortSignal.abort() }),
  ).rejects.toThrow();
  expect(await loadLocation("one", "a")).toEqual(file);
  await updateLocation("one", "a", { remove: undefined });
  expect(await loadLocation("one", "a")).toBeUndefined();
});
