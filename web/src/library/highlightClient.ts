import { wrap, type Remote } from "comlink";
import {
  canHighlight,
  normalizeNewlines,
  splitPlainLines,
  type HighlightResult,
} from "./highlightCustom";
import type { HighlightWorker } from "./highlight.worker";
import { textFormatOptions } from "./textFormatRegistry";

const HIGHLIGHT_TIMEOUT_MS = 2_500;

let rawWorker: Worker | undefined;
let remote: Remote<HighlightWorker> | undefined;

function resetWorker() {
  rawWorker?.terminate();
  rawWorker = undefined;
  remote = undefined;
}

function getWorker(): Remote<HighlightWorker> | null {
  if (typeof Worker === "undefined") return null;
  if (!remote) {
    try {
      rawWorker = new Worker(
        new URL("./highlight.worker.ts", import.meta.url),
        { type: "module" },
      );
      remote = wrap<HighlightWorker>(rawWorker);
    } catch {
      resetWorker();
      return null;
    }
  }
  return remote;
}

function raceWithTimeout(
  work: Promise<HighlightResult>,
  fallbackText: string,
): Promise<HighlightResult> {
  const startedBy = rawWorker;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (rawWorker === startedBy) resetWorker();
      resolve({
        lines: splitPlainLines(fallbackText),
        highlighted: false,
        skippedReason: "timeout",
      });
    }, HIGHLIGHT_TIMEOUT_MS);
    work
      .then((result) => {
        clearTimeout(timer);
        return resolve(result);
      })
      .catch(() => {
        clearTimeout(timer);
        resolve({ lines: splitPlainLines(fallbackText), highlighted: false });
      });
  });
}

/**
 * Runs syntax highlighting in a dedicated Web Worker when available,
 * with timeout and graceful fallback to plain lines.
 */
export async function highlightAsync(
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
  const options = textFormatOptions(format);
  const worker =
    options?.highlightGrammar || options?.customHighlight ? getWorker() : null;
  if (!worker) {
    return { lines: splitPlainLines(normalized), highlighted: false };
  }
  return raceWithTimeout(worker.highlight(normalized, format), normalized);
}
