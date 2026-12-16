import { expect, test } from "vitest";
import { fenceFormat, textFormat } from "./textFormat";

test.each([
  ["DOCS.MARKDOWN", "md"],
  ["mod.mjs", "js"],
  ["stream.ndjson", "jsonl"],
  ["ci.yml", "yaml"],
  ["fix.patch", "diff"],
])(
  "resolves extension alias %s before a generic MIME type",
  (name, expected) => {
    expect(textFormat(name, "text/plain")).toBe(expected);
  },
);

test("detects dotfiles, paths, MIME fallbacks, and unknown binaries", () => {
  expect(textFormat(".bashrc", "")).toBe("sh");
  expect(textFormat(".env", "")).toBe("env");
  expect(textFormat(".env.production", "")).toBe("env");
  expect(textFormat("dir/sub/Main.TS", "application/octet-stream")).toBe("ts");
  expect(textFormat("C:\\work\\query.SQL", "")).toBe("sql");

  expect(textFormat("README", "text/markdown; charset=utf-8")).toBe("md");
  expect(textFormat("payload", "application/problem+json")).toBe("json");
  expect(textFormat("feed", "application/atom+xml")).toBe("xml");
  expect(textFormat("plain", "text/x-custom")).toBe("txt");

  expect(textFormat("photo.png", "image/png")).toBeNull();
  expect(textFormat("archive.bin", "application/octet-stream")).toBeNull();
  expect(textFormat("", "")).toBeNull();
});

test("ignores inherited Object.prototype properties in names, extensions, MIME, and fences", () => {
  const inherited = [
    "constructor",
    "toString",
    "valueOf",
    "hasOwnProperty",
    "__proto__",
  ];

  for (const key of inherited) {
    expect(textFormat(key, "")).toBeNull();
    expect(textFormat(`file.${key}`, "")).toBeNull();
    expect(textFormat("file", key)).toBeNull();
    expect(fenceFormat(key)).toBeNull();
  }
});

test("maps Markdown code fence info strings to canonical formats", () => {
  expect(fenceFormat("ts")).toBe("ts");
  expect(fenceFormat("TypeScript {1-3}")).toBe("ts");
  expect(fenceFormat("javascript")).toBe("js");
  expect(fenceFormat("python3 title=demo.py")).toBe("py");
  expect(fenceFormat("kotlin")).toBe("kt");
  expect(fenceFormat("golang")).toBe("go");
  expect(fenceFormat("rust")).toBe("rs");
  expect(fenceFormat("shell")).toBe("sh");
  expect(fenceFormat("bash")).toBe("sh");
  expect(fenceFormat("postgresql")).toBe("sql");
  expect(fenceFormat("yml")).toBe("yaml");
  expect(fenceFormat("patch")).toBe("diff");
  expect(fenceFormat("   ")).toBeNull();
  expect(fenceFormat(null)).toBeNull();
  expect(fenceFormat(undefined)).toBeNull();
});
