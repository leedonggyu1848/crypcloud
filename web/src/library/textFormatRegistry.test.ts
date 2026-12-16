import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { expect, test } from "vitest";
import { loadGrammar } from "./text/grammarLoaders";
import { language } from "./text/languages";
import { TextContent } from "./TextContent";
import { fenceFormat, textFormat } from "./textFormat";
import { TEXT_FORMATS, textFormatOptions } from "./textFormatRegistry";

test("registered formats resolve by filename and fence, and load their declared grammars", async () => {
  for (const format of Object.keys(TEXT_FORMATS)) {
    expect(textFormat("file." + format, "text/plain"), format).toBe(format);
    expect(fenceFormat(format), format).toBe(format);
    const options = textFormatOptions(format)!;
    const editor = await language(format);
    if (options.editorGrammar)
      expect(editor, format).toBe(
        (await loadGrammar(options.editorGrammar)).extension,
      );
    else expect(editor, format).toBeUndefined();
    if (options.preview === "plain") continue;
    if (options.highlightGrammar)
      expect(await loadGrammar(options.highlightGrammar), format).toBeDefined();
    else expect(options.customHighlight, format).toBe(format);
  }
});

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
  (format, editor, highlight) => {
    expect(textFormatOptions(format)).toMatchObject({
      editorGrammar: editor,
      highlightGrammar: highlight,
    });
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
