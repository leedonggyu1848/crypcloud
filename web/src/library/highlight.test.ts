import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { CodePreview } from "./CodePreview";
import {
  highlightText,
  MAX_HIGHLIGHT_CHARS,
  MAX_SINGLE_LINE,
} from "./highlight";
import { TextContent } from "./TextContent";

const LANGUAGE_SAMPLES: [string, string][] = [
  ["js", "const count = 42; // js"],
  ["jsx", "export const App = () => <div>Hello</div>;"],
  ["ts", "const count: number = 42;"],
  ["tsx", "export const App = ({ id }: { id: string }) => <p>{id}</p>;"],
  ["py", "def greet(name):\n    return f'hi {name}'"],
  ["java", "public class Main { int x = 1; }"],
  ["kt", "val total: Int = 10 // kotlin"],
  ["go", 'package main\nfunc main() { println("hi") }'],
  ["rs", 'fn main() { let x = 1; println!("{}", x); }'],
  ["c", "int main(void) { return 0; }"],
  ["cpp", "int main() { auto x = 1; return x; }"],
  ["sh", 'echo "hello" # shell'],
  ["sql", "SELECT id, name FROM files WHERE size > 0;"],
  ["html", '<div class="box">Hello</div>'],
  ["css", ".box { color: #fff; margin: 0; }"],
  ["json", '{"key": "value", "ok": true, "n": 1}'],
  ["jsonc", '{\n  // comment\n  "key": 1\n}'],
  ["json5", "{ key: 'value', hex: 0xff }"],
  ["jsonl", '{"a": 1}\n{"b": 2}'],
  ["yaml", "name: crypcloud\ncount: 3 # yaml"],
  ["toml", "[server]\nport = 8080 # toml"],
  ["ini", "; comment\n[section]\nkey=value"],
  ["env", "PORT=8080\n# comment"],
  ["xml", '<root id="1"><item>text</item></root>'],
  ["csv", 'name,age,city\n"Kim, Min",30,Seoul'],
  ["tsv", "name\tage\tcity\nKim\t30\tSeoul"],
  ["md", "# Title\n**bold** [link](https://example.com)"],
  ["diff", "@@ -1,2 +1,2 @@\n-old\n+new"],
  ["log", '2026-01-01T12:00:00Z ERROR failed to open "file.txt"'],
];

test("highlights all supported code, data, and other text formats without losing text", async () => {
  for (const [format, sample] of LANGUAGE_SAMPLES) {
    const result = await highlightText(sample, format);
    expect(result.highlighted, format).toBe(true);
    const roundTrip = result.lines
      .map((line) => line.map((token) => token.text).join(""))
      .join("\n");
    expect(roundTrip, format).toBe(sample);
    const hasStyledToken = result.lines.some((line) =>
      line.some((token) => token.cls.length > 0),
    );
    expect(hasStyledToken, `${format} should emit styled tokens`).toBe(true);
  }
});

test("assigns distinct column classes for CSV/TSV including quoted delimiters", async () => {
  const csv = 'a,b,c\n"1,2",3,"4""5"';
  const result = await highlightText(csv, "csv");
  expect(result.lines).toHaveLength(2);
  const second = result.lines[1]!;
  expect(second.find((t) => t.text === '"1,2"')?.cls).toBe("tok-col-0");
  expect(second.find((t) => t.text === "3")?.cls).toBe("tok-col-1");
  expect(second.find((t) => t.text === '"4""5"')?.cls).toBe("tok-col-2");
});

test("highlights log severities and timestamps", async () => {
  const log = [
    "2026-01-01 10:00:00 INFO started",
    "2026-01-01 10:00:01 WARN retrying",
    "2026-01-01 10:00:02 ERROR crashed",
    "2026-01-01 10:00:03 DEBUG detail",
  ].join("\n");
  const result = await highlightText(log, "log");
  const classes = result.lines.flat().map((token) => token.cls);
  expect(classes).toContain("tok-meta");
  expect(classes).toContain("tok-log-info");
  expect(classes).toContain("tok-log-warn");
  expect(classes).toContain("tok-log-error");
  expect(classes).toContain("tok-log-debug");
});

test("falls back cleanly for unknown formats, inherited names, and oversized text", async () => {
  for (const fmt of ["unknown", "constructor", "toString", "__proto__"]) {
    const res = await highlightText("hello\r\nworld", fmt);
    expect(res.highlighted).toBe(false);
    expect(res.lines).toHaveLength(2);
  }

  const huge = "a\n".repeat(Math.ceil(MAX_HIGHLIGHT_CHARS / 2) + 5);
  const hugeRes = await highlightText(huge, "js");
  expect(hugeRes.highlighted).toBe(false);
  expect(hugeRes.skippedReason).toBe("large");

  const longLine = "x".repeat(MAX_SINGLE_LINE + 10);
  const longRes = await highlightText(longLine, "js");
  expect(longRes.highlighted).toBe(false);
  expect(longRes.skippedReason).toBe("large");
});

test("CodePreview emits 1-based data-line attributes and TextContent renders plain fallback", () => {
  const codeHtml = renderToStaticMarkup(
    createElement(CodePreview, {
      text: "line one\n\nline three",
      format: "ts",
      truncated: true,
    }),
  );
  expect(codeHtml).toContain('data-line="1"');
  expect(codeHtml).toContain('data-line="2"');
  expect(codeHtml).toContain('data-line="3"');
  expect(codeHtml).toContain("줄바꿈");

  const plainHtml = renderToStaticMarkup(
    createElement(TextContent, {
      text: "plain text",
      format: null,
      truncated: true,
    }),
  );
  expect(plainHtml).toContain("<pre>plain text</pre>");
});
