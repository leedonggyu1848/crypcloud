import type { Tree } from "@lezer/common";
import { classHighlighter, highlightCode } from "@lezer/highlight";
import {
  canHighlight,
  highlightDelimited,
  highlightLog,
  MAX_HIGHLIGHT_CHARS,
  MAX_SINGLE_LINE,
  normalizeNewlines,
  splitPlainLines,
  type HighlightedLine,
  type HighlightResult,
  type Token,
} from "./highlightCustom";
import { textFormatOptions } from "./textFormatRegistry";

export {
  canHighlight,
  MAX_HIGHLIGHT_CHARS,
  MAX_SINGLE_LINE,
  normalizeNewlines,
  splitPlainLines,
};
export type { HighlightedLine, HighlightResult, Token };

function runCustomHighlighter(
  text: string,
  kind: "csv" | "tsv" | "log" | undefined,
): HighlightedLine[] | null {
  if (kind === "csv") return highlightDelimited(text, ",");
  if (kind === "tsv") return highlightDelimited(text, "\t");
  if (kind === "log") return highlightLog(text);
  return null;
}

function collectLezerLines(text: string, tree: Tree): HighlightedLine[] {
  const lines: HighlightedLine[] = [];
  let current: HighlightedLine = [];
  highlightCode(
    text,
    tree,
    classHighlighter,
    (tokenText, classes) => {
      if (!tokenText) return;
      const last = current[current.length - 1];
      if (last && last.cls === classes) last.text += tokenText;
      else current.push({ text: tokenText, cls: classes });
    },
    () => {
      lines.push(current);
      current = [];
    },
  );
  lines.push(current);
  return lines;
}

/**
 * Highlights text for a canonical format into per-line token arrays.
 * Falls back to plain unhighlighted lines on oversized input or parser errors.
 */
export async function highlightText(
  text: string,
  format: string,
): Promise<HighlightResult> {
  const normalized = normalizeNewlines(text);
  if (!canHighlight(normalized)) {
    return {
      lines: splitPlainLines(normalized),
      highlighted: false,
      skippedReason: "large",
    };
  }
  try {
    const options = textFormatOptions(format);
    const custom = runCustomHighlighter(normalized, options?.customHighlight);
    if (custom) return { lines: custom, highlighted: true };
    if (!options?.highlightGrammar) {
      return { lines: splitPlainLines(normalized), highlighted: false };
    }
    const { loadParser } = await import("./highlightGrammars");
    const parser = await loadParser(options.highlightGrammar);
    const tree = parser.parse(normalized);
    return { lines: collectLezerLines(normalized, tree), highlighted: true };
  } catch {
    return { lines: splitPlainLines(normalized), highlighted: false };
  }
}
