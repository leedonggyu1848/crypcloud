import type { StreamLanguage } from "@codemirror/language";
import type { Parser } from "@lezer/common";

type ParserLoader = () => Promise<Parser>;

const loadLegacy = <T extends string>(
  loader: () => Promise<Record<T, Parameters<typeof StreamLanguage.define>[0]>>,
  exportName: T,
): ParserLoader => {
  return async () => {
    const [{ StreamLanguage }, mod] = await Promise.all([
      import("@codemirror/language"),
      loader(),
    ]);
    return StreamLanguage.define(mod[exportName]).parser;
  };
};

const PARSER_LOADERS: Record<string, ParserLoader> = {
  js: () =>
    import("@codemirror/lang-javascript").then(
      (m) => m.javascript().language.parser,
    ),
  jsx: () =>
    import("@codemirror/lang-javascript").then(
      (m) => m.javascript({ jsx: true }).language.parser,
    ),
  ts: () =>
    import("@codemirror/lang-javascript").then(
      (m) => m.javascript({ typescript: true }).language.parser,
    ),
  tsx: () =>
    import("@codemirror/lang-javascript").then(
      (m) => m.javascript({ typescript: true, jsx: true }).language.parser,
    ),
  py: () =>
    import("@codemirror/lang-python").then((m) => m.python().language.parser),
  java: () =>
    import("@codemirror/lang-java").then((m) => m.java().language.parser),
  kt: loadLegacy(() => import("@codemirror/legacy-modes/mode/clike"), "kotlin"),
  go: () => import("@codemirror/lang-go").then((m) => m.go().language.parser),
  rs: () =>
    import("@codemirror/lang-rust").then((m) => m.rust().language.parser),
  c: () => import("@codemirror/lang-cpp").then((m) => m.cpp().language.parser),
  cpp: () =>
    import("@codemirror/lang-cpp").then((m) => m.cpp().language.parser),
  sh: loadLegacy(() => import("@codemirror/legacy-modes/mode/shell"), "shell"),
  sql: () =>
    import("@codemirror/lang-sql").then((m) => m.sql().language.parser),
  html: () =>
    import("@codemirror/lang-html").then((m) => m.html().language.parser),
  css: () =>
    import("@codemirror/lang-css").then((m) => m.css().language.parser),
  json: () =>
    import("@codemirror/lang-json").then((m) => m.json().language.parser),
  jsonl: () =>
    import("@codemirror/lang-json").then((m) => m.json().language.parser),
  jsonc: () =>
    import("@codemirror/lang-javascript").then(
      (m) => m.javascript().language.parser,
    ),
  json5: () =>
    import("@codemirror/lang-javascript").then(
      (m) => m.javascript().language.parser,
    ),
  yaml: () =>
    import("@codemirror/lang-yaml").then((m) => m.yaml().language.parser),
  toml: loadLegacy(() => import("@codemirror/legacy-modes/mode/toml"), "toml"),
  ini: loadLegacy(
    () => import("@codemirror/legacy-modes/mode/properties"),
    "properties",
  ),
  env: loadLegacy(
    () => import("@codemirror/legacy-modes/mode/properties"),
    "properties",
  ),
  xml: () =>
    import("@codemirror/lang-xml").then((m) => m.xml().language.parser),
  md: () =>
    import("@codemirror/lang-markdown").then(
      (m) => m.markdown().language.parser,
    ),
  diff: loadLegacy(() => import("@codemirror/legacy-modes/mode/diff"), "diff"),
};

const cache = new Map<string, Promise<Parser>>();

/** Lazily loads and caches a Lezer/StreamLanguage parser for a canonical format. */
export function loadParser(format: string): Promise<Parser | null> {
  if (!Object.hasOwn(PARSER_LOADERS, format)) return Promise.resolve(null);
  const existing = cache.get(format);
  if (existing) return existing;
  const loader = PARSER_LOADERS[format]!;
  const pending = loader().catch((error: unknown) => {
    cache.delete(format);
    throw error;
  });
  cache.set(format, pending);
  return pending;
}
