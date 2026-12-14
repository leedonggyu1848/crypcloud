import { useEffect, useMemo, useState } from "react";
import { WrapText } from "lucide-react";
import {
  splitPlainLines,
  type HighlightedLine,
  type HighlightResult,
} from "./highlightCustom";
import { highlightAsync } from "./highlightClient";
import "./textPreview.css";

export type CodePreviewProps = {
  text: string;
  format: string;
  truncated: boolean;
  jump?: { line: number };
};

type RenderState = {
  key: string;
  result: HighlightResult;
};

// Byte limits alone still allow 100,000 line breaks or one token per byte.
const pageSize = 500;
const tokenLimit = 6000;

function PageControls({
  offset,
  count,
  go,
}: {
  offset: number;
  count: number;
  go: (offset: number) => void;
}) {
  if (count <= pageSize) return null;
  return (
    <div className="text-preview-bar">
      <button
        type="button"
        disabled={offset === 0}
        onClick={() => go(offset - pageSize)}
      >
        이전 줄 보기
      </button>
      <span>
        {offset + 1}–{Math.min(offset + pageSize, count)} / {count}줄
      </span>
      <button
        type="button"
        disabled={offset + pageSize >= count}
        onClick={() => go(offset + pageSize)}
      >
        다음 줄 보기
      </button>
    </div>
  );
}

function CodeLines({
  lines,
  offset,
  target,
}: {
  target?: number;
  lines: HighlightedLine[];
  offset: number;
}) {
  return (
    <code>
      {lines.map((tokens, index) => (
        <span
          className={
            target === offset + index + 1
              ? "code-line json-error-line"
              : "code-line"
          }
          ref={
            target === offset + index + 1
              ? (element) => element?.scrollIntoView({ block: "center" })
              : undefined
          }
          data-line={offset + index + 1}
          key={offset + index}
        >
          {tokens.length > 0 ? (
            tokens.map((token, tokenIndex) =>
              token.cls ? (
                <span className={token.cls} key={tokenIndex}>
                  {token.text}
                </span>
              ) : (
                token.text
              ),
            )
          ) : (
            <br />
          )}
        </span>
      ))}
    </code>
  );
}

function usePage(text: string, jump: CodePreviewProps["jump"]) {
  const [page, setPage] = useState<{
    text: string;
    jump: CodePreviewProps["jump"];
    offset: number;
  }>();
  const offset =
    page?.text === text && page.jump === jump
      ? page.offset
      : Math.floor(((jump?.line ?? 1) - 1) / pageSize) * pageSize;
  return {
    offset,
    go: (next: number) => setPage({ text, jump, offset: next }),
  };
}

function useLines(text: string, format: string) {
  const requestKey = `${format}\0${text}`;
  const fallbackLines = useMemo(() => splitPlainLines(text), [text]);
  const [rendered, setRendered] = useState<RenderState | null>(null);

  useEffect(() => {
    let cancelled = false;
    void highlightAsync(text, format).then((result) => {
      if (!cancelled) setRendered({ key: requestKey, result });
      return result;
    });
    return () => {
      cancelled = true;
    };
  }, [text, format, requestKey]);

  const active = rendered?.key === requestKey ? rendered.result : null;
  const lines = active?.lines ?? fallbackLines;
  return { lines, fallbackLines, skipped: active?.skippedReason };
}

export function CodePreview({ text, format, jump }: CodePreviewProps) {
  const { offset, go } = usePage(text, jump);

  const [wrap, setWrap] = useState(false);
  const { lines, fallbackLines, skipped } = useLines(text, format);
  const digits = String(lines.length).length;
  const page = lines.slice(offset, offset + pageSize);
  const dense =
    page.reduce((count, tokens) => count + tokens.length, 0) > tokenLimit;

  return (
    <div className="text-preview code-preview">
      <div className="text-preview-bar">
        <span className="text-preview-badge">{format.toUpperCase()}</span>
        <button
          type="button"
          className="text-preview-toggle"
          aria-pressed={wrap}
          onClick={() => setWrap((prev) => !prev)}
        >
          <WrapText />
          줄바꿈
        </button>
      </div>
      <PageControls offset={offset} go={go} count={lines.length} />
      {(dense || skipped) && (
        <p className="text-preview-notice">
          파일 크기가 크거나 긴 줄이 있어 문법 강조를 생략했습니다.
        </p>
      )}
      <pre
        key={offset}
        className={wrap ? "code-view code-wrap" : "code-view"}
        data-format={format}
        data-digits={digits > 3 ? digits : undefined}
      >
        <CodeLines
          target={jump?.line}
          offset={offset}
          lines={dense ? fallbackLines.slice(offset, offset + pageSize) : page}
        />
      </pre>
    </div>
  );
}
