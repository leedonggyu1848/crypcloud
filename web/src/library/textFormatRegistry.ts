import type { Parser } from "./text/prettier";
import type { GrammarKey } from "./text/grammarLoaders";

type PreviewKind = "plain" | "code" | "markdown" | "json";

type FormatOptions = {
  preview: PreviewKind;
  formatter?: Parser;
  editorGrammar?: GrammarKey;
  highlightGrammar?: GrammarKey;
  customHighlight?: "csv" | "tsv" | "log";
};

function withGrammar(grammar: GrammarKey, formatter?: Parser): FormatOptions {
  return {
    preview: "code",
    editorGrammar: grammar,
    highlightGrammar: grammar,
    formatter,
  };
}

const json = { ...withGrammar("json"), preview: "json" } as const;

export const TEXT_FORMATS = {
  txt: { preview: "plain" },
  md: { ...withGrammar("md", "markdown"), preview: "markdown" },
  json: { ...json, formatter: "json-stringify" },
  jsonl: json,
  // The raw view uses JavaScript for comments and JSON5 syntax.
  jsonc: { ...json, highlightGrammar: "js", formatter: "jsonc" },
  json5: { ...json, highlightGrammar: "js", formatter: "json5" },
  // The editor accepts JSX in .js, while raw .js highlighting uses JavaScript.
  js: { ...withGrammar("jsx", "babel"), highlightGrammar: "js" },
  jsx: withGrammar("jsx", "babel"),
  ts: withGrammar("ts", "typescript"),
  tsx: withGrammar("tsx", "typescript"),
  py: withGrammar("py"),
  java: withGrammar("java"),
  kt: withGrammar("kt"),
  go: withGrammar("go"),
  rs: withGrammar("rs"),
  c: withGrammar("cpp"),
  cpp: withGrammar("cpp"),
  sh: withGrammar("sh"),
  sql: withGrammar("sql"),
  html: withGrammar("html", "html"),
  css: withGrammar("css", "css"),
  yaml: withGrammar("yaml", "yaml"),
  toml: withGrammar("toml"),
  ini: withGrammar("ini"),
  env: withGrammar("ini"),
  xml: withGrammar("xml"),
  csv: { preview: "code", customHighlight: "csv" },
  tsv: { preview: "code", customHighlight: "tsv" },
  log: { preview: "code", customHighlight: "log" },
  diff: { preview: "code", highlightGrammar: "diff" },
} satisfies Record<string, FormatOptions>;

export type TextFormat = keyof typeof TEXT_FORMATS;

export function isTextFormat(format: string): format is TextFormat {
  return Object.hasOwn(TEXT_FORMATS, format);
}

export function textFormatOptions(
  format: string | null,
): FormatOptions | undefined {
  return format && isTextFormat(format) ? TEXT_FORMATS[format] : undefined;
}
