import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { expect, test } from "vitest";
import { loadGrammar } from "./text/grammarLoaders";
import { language } from "./text/languages";
import { TextContent } from "./TextContent";
import { fenceFormat, textFormat } from "./textFormat";
import { TEXT_FORMATS, textFormatOptions } from "./textFormatRegistry";

const support = [
  {
    formats: [
      "js",
      "jsx",
      "ts",
      "tsx",
      "py",
      "java",
      "kt",
      "go",
      "rs",
      "c",
      "cpp",
      "sh",
      "sql",
      "html",
      "css",
      "yaml",
      "toml",
      "ini",
      "env",
      "xml",
    ],
    preview: "code",
    editor: true,
    highlight: "grammar",
  },
  {
    formats: ["json", "jsonc", "json5", "jsonl"],
    preview: "json",
    editor: true,
    highlight: "grammar",
  },
  { formats: ["md"], preview: "markdown", editor: true, highlight: "grammar" },
  { formats: ["diff"], preview: "code", editor: false, highlight: "grammar" },
  {
    formats: ["csv", "tsv", "log"],
    preview: "code",
    editor: false,
    highlight: "custom",
  },
  { formats: ["txt"], preview: "plain", editor: false, highlight: null },
];

test("the support matrix covers every registered canonical format", () => {
  expect(support.flatMap(({ formats }) => formats).toSorted()).toEqual(
    Object.keys(TEXT_FORMATS).toSorted(),
  );
});

test.each(support)(
  "routes $formats to the $preview preview",
  async ({ formats, preview, editor, highlight }) => {
    for (const format of formats) {
      expect(textFormat(`file.${format}`, ""), format).toBe(format);
      expect(fenceFormat(format), format).toBe(format);
      const options = textFormatOptions(format);
      expect(options?.preview, format).toBe(preview);
      const extension = await language(format);
      expect(extension !== undefined, format).toBe(editor);
      expect(Boolean(options?.highlightGrammar), format).toBe(
        highlight === "grammar",
      );
      expect(options?.customHighlight, format).toBe(
        highlight === "custom" ? format : undefined,
      );
    }
  },
);

test.each([
  ["js", "jsx", "js"],
  ["jsx", "jsx", "jsx"],
  ["jsonc", "json", "js"],
  ["json5", "json", "js"],
  ["jsonl", "json", "json"],
  ["c", "cpp", "cpp"],
  ["env", "ini", "ini"],
] as const)(
  "%s uses %s in the editor and %s for highlighting",
  async (format, editor, highlight) => {
    expect(textFormatOptions(format)?.highlightGrammar).toBe(highlight);
    expect(await language(format)).toBe((await loadGrammar(editor)).extension);
  },
);

test.each([null, "unknown", "__proto__", "constructor", "toString"])(
  "uses plain text for unregistered format %s",
  (format) => {
    expect(textFormatOptions(format)).toBeUndefined();
    expect(language(format)).toBeUndefined();
  },
);

test.each([
  ["js", 'data-format="js"'],
  ["md", 'class="text-preview markdown-preview"'],
  ["jsonc", "JSON을 분석하는 중"],
  ["unknown", 'class="text-preview plain-preview"'],
])("renders the registered preview for %s", async (format, marker) => {
  const stream = await renderToReadableStream(
    createElement(TextContent, { text: "sample", format, truncated: false }),
  );
  await stream.allReady;
  expect(await new Response(stream).text()).toContain(marker);
});
