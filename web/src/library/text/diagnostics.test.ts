import { expect, test } from "vitest";
import { diagnostic } from "./diagnostics";

test.each([
  ["json", "{}", "{"],
  ["toml", "key = 1", "a ="],
  ["yaml", "key: value", "key: ["],
  ["ini", "[section]\nkey=value", "[section"],
  ["env", "export FOO=bar", "FOO"],
] as const)(
  "recognizes invalid %s without blocking saves",
  async (format, valid, invalid) => {
    expect(await diagnostic(format, valid)).toBe("");
    expect(await diagnostic(format, invalid)).toContain("문법 오류");
  },
);
