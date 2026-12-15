import type { Parser } from "@lezer/common";
import { loadGrammar, type GrammarKey } from "./text/grammarLoaders";

export async function loadParser(key: GrammarKey): Promise<Parser> {
  const grammar = await loadGrammar(key);
  return "language" in grammar ? grammar.language.parser : grammar.parser;
}
