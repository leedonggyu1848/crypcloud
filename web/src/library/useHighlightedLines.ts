import { useEffect, useMemo, useState } from "react";
import { splitPlainLines, type HighlightedLine } from "./highlightCustom";
import { highlightAsync } from "./highlightClient";

export function useHighlightedLines(text: string, format: string | null) {
  const fallbackLines = useMemo(() => splitPlainLines(text), [text]);
  const [rendered, setRendered] = useState<{
    text: string;
    format: string;
    lines: HighlightedLine[];
  }>();

  useEffect(() => {
    if (!format) return undefined;
    let cancelled = false;
    void highlightAsync(text, format).then((result) => {
      if (!cancelled) setRendered({ text, format, lines: result.lines });
      return result;
    });
    return () => {
      cancelled = true;
    };
  }, [text, format]);

  const lines =
    rendered?.text === text && rendered.format === format
      ? rendered.lines
      : fallbackLines;
  return { lines, fallbackLines };
}
