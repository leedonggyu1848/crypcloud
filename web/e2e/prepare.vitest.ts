import type { Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { prepare } from "./prepare.ts";
import { setup } from "./renditionFixtures.ts";

vi.mock("@playwright/test", () => ({ expect: (locator: unknown) => locator }));
vi.mock("node:fs/promises", () => ({ readFile: vi.fn() }));

const origin = "http://localhost:8080";
beforeEach(() => {
  vi.stubEnv("E2E_ORIGIN", origin);
  vi.mocked(readFile).mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

function isPage(value: unknown): value is Page {
  return typeof value === "object" && value !== null && "goto" in value;
}

function pageWithDownload(path: string) {
  const buffer = Buffer.from(
    JSON.stringify({
      format: 1,
      vault: randomUUID(),
      secret: Buffer.alloc(32).toString("base64"),
    }),
  );
  const file = {
    name: path + ".key",
    mimeType: "application/octet-stream",
    buffer,
  };
  const input = {
    setInputFiles: vi.fn(),
    toBeVisible: vi.fn(),
    toHaveCount: vi.fn(),
    toHaveValue: vi.fn(),
  };
  const selectOption = vi.fn();
  const stub = {
    goto: vi.fn(),
    fill: vi.fn<(selector: string, value: string) => void>(),
    click: vi.fn(),
    locator: vi.fn((_selector: string) => input),
    getByRole: vi.fn(() => ({ click: vi.fn() })),
    waitForEvent: vi.fn().mockResolvedValue({
      path: () => Promise.resolve(path),
      suggestedFilename: () => file.name,
    }),
    getByLabel: vi.fn(() => ({ selectOption })),
    keyboard: { press: vi.fn() },
  };
  const page: unknown = stub;
  if (!isPage(page)) throw Error("Expected stub page");
  return { ...stub, page, file, input, selectOption };
}

it("reuses only the calling page's key across unlocks", async () => {
  const first = pageWithDownload("first");
  const second = pageWithDownload("second");
  const downloads = new Map([
    ["first", first.file.buffer],
    ["second", second.file.buffer],
  ]);
  vi.mocked(readFile).mockImplementation((path) => {
    const buffer = typeof path === "string" ? downloads.get(path) : undefined;
    if (!buffer) throw Error("Unexpected download path");
    return Promise.resolve(buffer);
  });

  const [unlockFirst, unlockSecond] = await Promise.all([
    prepare(first.page),
    prepare(second.page),
  ]);
  await first.page.click('[title="키 잠금"]');
  await unlockFirst();
  expect(second.input.setInputFiles.mock.calls).toEqual([[second.file]]);
  await second.page.click('[title="키 잠금"]');
  await unlockSecond();

  expect(first.fill.mock.calls[0]?.[1]).not.toBe(
    second.fill.mock.calls[0]?.[1],
  );
  for (const fixture of [first, second]) {
    expect(fixture.goto).toHaveBeenCalledExactlyOnceWith(origin);
    expect(fixture.waitForEvent).toHaveBeenCalledExactlyOnceWith("download");
    expect(fixture.input.setInputFiles.mock.calls).toEqual([
      [fixture.file],
      [fixture.file],
    ]);
    expect(fixture.input.toBeVisible).toHaveBeenCalledTimes(2);
  }
});

it.each([undefined, false])(
  "prepares video with preferCopies = %s",
  async (preferCopies) => {
    const fixture = pageWithDownload("video");
    vi.mocked(readFile).mockResolvedValueOnce(fixture.file.buffer);

    await setup(fixture.page, preferCopies);

    const signupName = fixture.fill.mock.calls[0]?.[1];
    expect(signupName).toMatch(/^STREAM-[0-9A-F]+$/);
    expect(fixture.input.toHaveValue).toHaveBeenCalledWith(
      signupName?.toLowerCase(),
    );
    if (preferCopies === false) {
      expect(fixture.getByLabel).not.toHaveBeenCalled();
    } else {
      expect(fixture.getByLabel).toHaveBeenCalledWith("기본 재생 화질");
      expect(fixture.selectOption).toHaveBeenCalledWith("auto");
      expect(fixture.keyboard.press).toHaveBeenCalledWith("Escape");
    }
  },
);
