import { StreamLanguage } from "@codemirror/language";
import type { Extension } from "@codemirror/state";

const grammars: Record<string, () => Promise<Extension>> = {
  js: async () =>
    (await import("@codemirror/lang-javascript")).javascript({ jsx: true }),
  ts: async () =>
    (await import("@codemirror/lang-javascript")).javascript({
      typescript: true,
    }),
  tsx: async () =>
    (await import("@codemirror/lang-javascript")).javascript({
      typescript: true,
      jsx: true,
    }),
  md: async () => (await import("@codemirror/lang-markdown")).markdown(),
  json: async () => (await import("@codemirror/lang-json")).json(),
  yaml: async () => (await import("@codemirror/lang-yaml")).yaml(),
  xml: async () => (await import("@codemirror/lang-xml")).xml(),
  html: async () => (await import("@codemirror/lang-html")).html(),
  css: async () => (await import("@codemirror/lang-css")).css(),
  py: async () => (await import("@codemirror/lang-python")).python(),
  go: async () => (await import("@codemirror/lang-go")).go(),
  rs: async () => (await import("@codemirror/lang-rust")).rust(),
  java: async () => (await import("@codemirror/lang-java")).java(),
  cpp: async () => (await import("@codemirror/lang-cpp")).cpp(),
  sql: async () => (await import("@codemirror/lang-sql")).sql(),
  kt: async () =>
    StreamLanguage.define(
      (await import("@codemirror/legacy-modes/mode/clike")).kotlin,
    ),
  sh: async () =>
    StreamLanguage.define(
      (await import("@codemirror/legacy-modes/mode/shell")).shell,
    ),
  toml: async () =>
    StreamLanguage.define(
      (await import("@codemirror/legacy-modes/mode/toml")).toml,
    ),
  ini: async () =>
    StreamLanguage.define(
      (await import("@codemirror/legacy-modes/mode/properties")).properties,
    ),
};
export function language(format: string | null) {
  const aliases = new Map([
    ["c", "cpp"],
    ["jsx", "js"],
    ["env", "ini"],
    ["jsonl", "json"],
    ["json5", "json"],
    ["jsonc", "json"],
  ]);
  const key = aliases.get(format ?? "") ?? format;
  return key && Object.hasOwn(grammars, key) ? grammars[key]!() : undefined;
}
