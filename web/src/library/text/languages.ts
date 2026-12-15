import type { Extension } from "@codemirror/state";
import { textFormatOptions } from "../textFormatRegistry";
import { loadGrammar } from "./grammarLoaders";

export function language(
  format: string | null,
): Promise<Extension> | undefined {
  const key = textFormatOptions(format)?.editorGrammar;
  return key
    ? loadGrammar(key).then((grammar) => grammar.extension)
    : undefined;
}
