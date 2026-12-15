import { isTextFormat, type TextFormat } from "./textFormatRegistry";

// Shared text format detection for preview (#65), editing (#64) and JSON
// views (#66). Every result is a lowercase canonical extension.

const EXTENSION_ALIASES: Record<string, TextFormat> = {
  text: "txt",
  markdown: "md",
  mdown: "md",
  mkd: "md",
  geojson: "json",
  webmanifest: "json",
  har: "json",
  ndjson: "jsonl",
  mjs: "js",
  cjs: "js",
  mts: "ts",
  cts: "ts",
  pyw: "py",
  pyi: "py",
  kts: "kt",
  h: "c",
  cc: "cpp",
  cxx: "cpp",
  "c++": "cpp",
  hpp: "cpp",
  hh: "cpp",
  hxx: "cpp",
  bash: "sh",
  zsh: "sh",
  ksh: "sh",
  htm: "html",
  xhtml: "html",
  yml: "yaml",
  cfg: "ini",
  conf: "ini",
  properties: "ini",
  xsd: "xml",
  xsl: "xml",
  xslt: "xml",
  svg: "xml",
  plist: "xml",
  rss: "xml",
  atom: "xml",
  tab: "tsv",
  patch: "diff",
};

const NAMES: Record<string, TextFormat> = {
  ".bashrc": "sh",
  ".bash_profile": "sh",
  ".zshrc": "sh",
  ".profile": "sh",
  ".env": "env",
  ".editorconfig": "ini",
  ".gitconfig": "ini",
  ".npmrc": "ini",
};

const MIMES: Record<string, TextFormat> = {
  "text/plain": "txt",
  "text/markdown": "md",
  "text/x-markdown": "md",
  "application/json": "json",
  "text/json": "json",
  "application/jsonc": "jsonc",
  "application/json5": "json5",
  "application/jsonl": "jsonl",
  "application/x-ndjson": "jsonl",
  "application/x-jsonlines": "jsonl",
  "text/javascript": "js",
  "application/javascript": "js",
  "application/x-javascript": "js",
  "text/jsx": "jsx",
  "application/typescript": "ts",
  "application/x-typescript": "ts",
  "text/typescript": "ts",
  "text/x-typescript": "ts",
  "text/tsx": "tsx",
  "text/x-python": "py",
  "application/x-python": "py",
  "text/x-java": "java",
  "text/x-java-source": "java",
  "text/x-kotlin": "kt",
  "text/x-go": "go",
  "text/rust": "rs",
  "text/x-rust": "rs",
  "text/x-c": "c",
  "text/x-csrc": "c",
  "text/x-chdr": "c",
  "text/x-c++src": "cpp",
  "text/x-c++hdr": "cpp",
  "application/x-sh": "sh",
  "application/x-shellscript": "sh",
  "text/x-shellscript": "sh",
  "text/x-sh": "sh",
  "application/sql": "sql",
  "text/x-sql": "sql",
  "text/html": "html",
  "application/xhtml+xml": "html",
  "text/css": "css",
  "application/yaml": "yaml",
  "application/x-yaml": "yaml",
  "text/yaml": "yaml",
  "text/x-yaml": "yaml",
  "application/toml": "toml",
  "text/x-toml": "toml",
  "text/x-ini": "ini",
  "application/xml": "xml",
  "text/xml": "xml",
  "text/csv": "csv",
  "text/tab-separated-values": "tsv",
  "text/x-diff": "diff",
  "text/x-patch": "diff",
  "text/x-log": "log",
};

// Names used after ``` in Markdown code blocks that are not extensions.
const ALIASES: Record<string, TextFormat> = {
  javascript: "js",
  node: "js",
  typescript: "ts",
  python: "py",
  python3: "py",
  kotlin: "kt",
  golang: "go",
  rust: "rs",
  shell: "sh",
  console: "sh",
  shellsession: "sh",
  docker: "sh",
  postgres: "sql",
  postgresql: "sql",
  mysql: "sql",
  sqlite: "sql",
  plaintext: "txt",
  plain: "txt",
  dotenv: "env",
};

function own(
  table: Record<string, TextFormat>,
  key: string,
): TextFormat | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

function extensionFormat(extension: string): TextFormat | undefined {
  return isTextFormat(extension)
    ? extension
    : own(EXTENSION_ALIASES, extension);
}

function mimeFormat(mime: string) {
  const type = mime.split(";")[0]!.trim().toLowerCase();
  if (!type) return null;
  const known = own(MIMES, type);
  if (known) return known;
  if (type.endsWith("+json")) return "json";
  if (type.endsWith("+xml")) return "xml";
  if (type.startsWith("text/")) return "txt";
  return null;
}

/**
 * Detects a text format from a file name and MIME type. The extension wins
 * over a generic MIME type. Returns null when neither looks like text.
 */
export function textFormat(name: string, mime: string): TextFormat | null {
  const base = (name.split(/[\\/]/).pop() ?? "").toLowerCase();
  const named =
    own(NAMES, base) ?? (base.startsWith(".env.") ? "env" : undefined);
  if (named) return named;
  const dot = base.lastIndexOf(".");
  const extension = dot > 0 ? extensionFormat(base.slice(dot + 1)) : undefined;
  return extension ?? mimeFormat(mime);
}

/** Maps a Markdown code block info string such as `ts` or `python`. */
export function fenceFormat(
  info: string | null | undefined,
): TextFormat | null {
  const word = (info ?? "").trim().split(/[\s{]/)[0]!.toLowerCase();
  if (!word) return null;
  return own(ALIASES, word) ?? extensionFormat(word) ?? null;
}
