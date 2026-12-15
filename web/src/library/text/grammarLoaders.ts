import type { javascript as javascriptSupport } from "@codemirror/lang-javascript";
import {
  StreamLanguage,
  type Language,
  type LanguageSupport,
  type StreamParser,
} from "@codemirror/language";

type Grammar = Language | LanguageSupport;

function legacy(load: () => Promise<StreamParser<unknown>>) {
  return async () => StreamLanguage.define(await load());
}

function javascript(options?: Parameters<typeof javascriptSupport>[0]) {
  return async () =>
    (await import("@codemirror/lang-javascript")).javascript(options);
}

const loaders = {
  js: javascript(),
  jsx: javascript({ jsx: true }),
  ts: javascript({ typescript: true }),
  tsx: javascript({ typescript: true, jsx: true }),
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
  kt: legacy(
    async () => (await import("@codemirror/legacy-modes/mode/clike")).kotlin,
  ),
  sh: legacy(
    async () => (await import("@codemirror/legacy-modes/mode/shell")).shell,
  ),
  toml: legacy(
    async () => (await import("@codemirror/legacy-modes/mode/toml")).toml,
  ),
  ini: legacy(
    async () =>
      (await import("@codemirror/legacy-modes/mode/properties")).properties,
  ),
  diff: legacy(
    async () => (await import("@codemirror/legacy-modes/mode/diff")).diff,
  ),
} satisfies Record<string, () => Promise<Grammar>>;

export type GrammarKey = keyof typeof loaders;

const cache = new Map<GrammarKey, Promise<Grammar>>();

export function loadGrammar(key: GrammarKey): Promise<Grammar> {
  const existing = cache.get(key);
  if (existing) return existing;
  const pending = loaders[key]().catch((error: unknown) => {
    cache.delete(key);
    throw error;
  });
  cache.set(key, pending);
  return pending;
}
