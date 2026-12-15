import type { Page } from "@playwright/test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { disposableOrigin } from "./origin.ts";
import { prepare } from "./prepare.ts";
import { setup } from "./renditionFixtures.ts";

const originalOrigin = process.env.E2E_ORIGIN;

afterEach(() => {
  if (originalOrigin === undefined) delete process.env.E2E_ORIGIN;
  else process.env.E2E_ORIGIN = originalOrigin;
});

function isPage(value: unknown): value is Page {
  return typeof value === "object" && value !== null && "goto" in value;
}

describe("disposableOrigin", () => {
  it.each([
    "http://localhost:8080",
    "http://127.0.0.1:8080",
    "http://localhost:5173",
    "http://127.0.0.1:4173",
  ])("accepts local HTTP origin %s", (origin) => {
    expect(disposableOrigin(origin)).toBe(origin);
    process.env.E2E_ORIGIN = origin;
    expect(disposableOrigin()).toBe(origin);
  });

  it.each([
    ["empty string", ""],
    ["missing port on localhost", "http://localhost"],
    ["missing port on loopback", "http://127.0.0.1"],
    ["empty port", "http://localhost:"],
    ["non-numeric port", "http://localhost:abc"],
    ["https scheme", "https://localhost:8080"],
    ["external host", "http://example.com:8080"],
    ["other loopback address", "http://127.0.0.2:8080"],
    ["spoofed host", "http://localhost.example.com:8080"],
    ["trailing slash", "http://localhost:8080/"],
    ["path suffix", "http://localhost:8080/api"],
    ["query suffix", "http://127.0.0.1:8080?x=1"],
    ["hash suffix", "http://localhost:8080#top"],
  ])("rejects %s (%s)", (_label, invalid) => {
    expect(() => disposableOrigin(invalid)).toThrow("Use disposable localhost");
    process.env.E2E_ORIGIN = invalid;
    expect(() => disposableOrigin()).toThrow("Use disposable localhost");
  });

  it("rejects undefined E2E_ORIGIN", () => {
    delete process.env.E2E_ORIGIN;
    expect(() => disposableOrigin()).toThrow("Use disposable localhost");
  });

  it("rejects invalid origins before prepare or setup navigates", async () => {
    const goto = vi.fn();
    const page: unknown = { goto };
    if (!isPage(page)) throw Error("Expected stub page");
    process.env.E2E_ORIGIN = "http://example.com:8080";
    await expect(prepare(page)).rejects.toThrow("Use disposable localhost");
    await expect(setup(page)).rejects.toThrow("Use disposable localhost");
    expect(goto).not.toHaveBeenCalled();
  });
});
