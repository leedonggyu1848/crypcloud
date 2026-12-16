import { formatWithCursor } from "prettier/standalone";
import type { Plugin } from "prettier";

const babel = () =>
  Promise.all([
    import("prettier/plugins/babel"),
    import("prettier/plugins/estree"),
  ]);
const plugins = {
  babel,
  "json-stringify": babel,
  jsonc: babel,
  json5: babel,
  typescript: () =>
    Promise.all([
      import("prettier/plugins/typescript"),
      import("prettier/plugins/estree"),
    ]),
  css: async () => [await import("prettier/plugins/postcss")],
  html: async () => [await import("prettier/plugins/html")],
  markdown: async () => [await import("prettier/plugins/markdown")],
  yaml: async () => [await import("prettier/plugins/yaml")],
} satisfies Record<string, () => Promise<Plugin[]>>;

export type Parser = keyof typeof plugins;
export type FormatRequest = {
  parser: Parser;
  text: string;
  cursorOffset: number;
};
export type FormatResult = { formatted: string; cursorOffset: number };

export async function formatDocument({
  parser,
  text,
  cursorOffset,
}: FormatRequest): Promise<FormatResult> {
  // Reject malformed JSON before the more permissive Babel parser can rewrite it.
  if (parser === "json-stringify") JSON.parse(text);
  const result = await formatWithCursor(text, {
    parser,
    plugins: await plugins[parser](),
    cursorOffset,
    embeddedLanguageFormatting: "off",
    endOfLine: "lf",
  });
  const formatted = text.endsWith("\n")
    ? result.formatted
    : result.formatted.replace(/\n$/, "");
  return {
    formatted,
    cursorOffset: Math.max(0, Math.min(formatted.length, result.cursorOffset)),
  };
}
