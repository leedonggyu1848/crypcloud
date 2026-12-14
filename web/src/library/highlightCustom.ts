export type Token = {
  text: string;
  cls: string;
};

export type HighlightedLine = Token[];

export type HighlightResult = {
  lines: HighlightedLine[];
  highlighted: boolean;
  skippedReason?: "large" | "timeout";
};

export const MAX_HIGHLIGHT_CHARS = 100_000;
export const MAX_SINGLE_LINE = 8_000;

export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

export function splitPlainLines(text: string): HighlightedLine[] {
  return normalizeNewlines(text)
    .split("\n")
    .map((line) => (line ? [{ text: line, cls: "" }] : []));
}

export function canHighlight(text: string): boolean {
  if (text.length > MAX_HIGHLIGHT_CHARS) return false;
  let lineStart = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\n") {
      if (i - lineStart > MAX_SINGLE_LINE) return false;
      lineStart = i + 1;
    }
  }
  return text.length - lineStart <= MAX_SINGLE_LINE;
}

const COLUMN_CLASSES = [
  "tok-col-0",
  "tok-col-1",
  "tok-col-2",
  "tok-col-3",
  "tok-col-4",
  "tok-col-5",
] as const;

function colClass(column: number): string {
  return COLUMN_CLASSES[column % COLUMN_CLASSES.length]!;
}

function pushToken(line: HighlightedLine, text: string, cls: string) {
  if (!text) return;
  const last = line[line.length - 1];
  if (last && last.cls === cls) last.text += text;
  else line.push({ text, cls });
}

type DelimitedState = {
  lines: HighlightedLine[];
  line: HighlightedLine;
  column: number;
  inQuotes: boolean;
  chunkStart: number;
};

function flushField(state: DelimitedState, text: string, end: number) {
  if (end > state.chunkStart) {
    pushToken(
      state.line,
      text.slice(state.chunkStart, end),
      colClass(state.column),
    );
  }
}

function finishLine(state: DelimitedState, resetColumn: boolean) {
  state.lines.push(state.line);
  state.line = [];
  if (resetColumn) state.column = 0;
}

/**
 * Tokenizes CSV or TSV with column-based CSS classes (`tok-col-0`..`tok-col-5`),
 * handling RFC-4180 quoted fields and multi-line quoted values.
 */
export function highlightDelimited(
  text: string,
  delimiter: "," | "\t",
): HighlightedLine[] {
  const state: DelimitedState = {
    lines: [],
    line: [],
    column: 0,
    inQuotes: false,
    chunkStart: 0,
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (state.inQuotes && text[i + 1] === '"') {
        i++;
        continue;
      }
      state.inQuotes = !state.inQuotes;
      continue;
    }
    if (ch === delimiter && !state.inQuotes) {
      flushField(state, text, i);
      pushToken(state.line, ch, "tok-punctuation");
      state.column++;
      state.chunkStart = i + 1;
      continue;
    }
    if (ch === "\n") {
      flushField(state, text, i);
      finishLine(state, !state.inQuotes);
      state.chunkStart = i + 1;
    }
  }

  flushField(state, text, text.length);
  state.lines.push(state.line);
  return state.lines;
}

const LOG_PATTERN =
  /(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)|\b(FATAL|CRITICAL|ERROR|ERR)\b|\b(WARN|WARNING)\b|\b(INFO|NOTICE)\b|\b(DEBUG|TRACE)\b|("(?:[^"\\]|\\.)*")/g;

function logMatchClass(match: RegExpExecArray): string {
  if (match[1]) return "tok-meta";
  if (match[2]) return "tok-log-error";
  if (match[3]) return "tok-log-warn";
  if (match[4]) return "tok-log-info";
  if (match[5]) return "tok-log-debug";
  return "tok-string";
}

function highlightLogLine(lineText: string): HighlightedLine {
  const tokens: HighlightedLine = [];
  let cursor = 0;
  LOG_PATTERN.lastIndex = 0;
  for (let m = LOG_PATTERN.exec(lineText); m; m = LOG_PATTERN.exec(lineText)) {
    if (m.index > cursor)
      pushToken(tokens, lineText.slice(cursor, m.index), "");
    pushToken(tokens, m[0], logMatchClass(m));
    cursor = m.index + m[0].length;
  }
  if (cursor < lineText.length) pushToken(tokens, lineText.slice(cursor), "");
  return tokens;
}

/** Highlights timestamps, log severity levels, and quoted strings in logs. */
export function highlightLog(text: string): HighlightedLine[] {
  return text.split("\n").map(highlightLogLine);
}
