import { expect, test } from "vitest";
import { TEXT_FORMATS, textFormatOptions } from "../textFormatRegistry";
import { formatDocument, type Parser } from "./prettier";

const samples = {
  babel: "const view=<div/>",
  typescript: "const view: JSX.Element=<div/>",
  "json-stringify": '{"id":9007199254740993,"id":1.0}',
  jsonc: '{/* units */"size":1}',
  json5: "{size:1,}",
  html: "<p  class='intro'>Hello</p>",
  css: "a{color:red}",
  yaml: "data: [1,2]",
  markdown: "#   Title",
} satisfies Record<Parser, string>;

test("each browser parser loads its plugins and formats a draft without changing its final newline", async () => {
  const parsers = new Set(
    Object.keys(TEXT_FORMATS).map(
      (format) => textFormatOptions(format)?.formatter,
    ),
  );
  for (const parser of parsers) {
    if (!parser) continue;
    const text = samples[parser];
    const { formatted, cursorOffset } = await formatDocument({
      parser,
      text,
      cursorOffset: text.length,
    });
    expect(formatted, parser).not.toBe(text);
    expect(formatted.endsWith("\n"), parser).toBe(false);
    expect(cursorOffset, parser).toBeLessThanOrEqual(formatted.length);
    const second = await formatDocument({
      parser,
      text: formatted + "\n",
      cursorOffset: 0,
    });
    expect(second.formatted, parser).toBe(formatted + "\n");
    if (parser === "json-stringify")
      expect(formatted.replaceAll(/\s/g, "")).toBe(text);
  }
});
