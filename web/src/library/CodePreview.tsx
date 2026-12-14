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
};

type RenderState = {
  key: string;
  result: HighlightResult;
};

function CodeLines({ lines }: { lines: HighlightedLine[] }) {
  return (
    <code>
      {lines.map((tokens, index) => (
        <span className="code-line" data-line={index + 1} key={index}>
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

export function CodePreview({ text, format, truncated }: CodePreviewProps) {
  const [wrap, setWrap] = useState(false);
  const requestKey = `${format}\0${text}`;
  const fallbackLines = useMemo(() => splitPlainLines(text), [text]);
  const [rendered, setRendered] = useState<RenderState | null>(null);

  useEffect(() => {
    let cancelled = false;
    void highlightAsync(text, format).then((result) => {
      if (!cancelled) setRendered({ key: requestKey, result });
    });
    return () => {
      cancelled = true;
    };
  }, [text, format, requestKey]);

  const active = rendered?.key === requestKey ? rendered.result : null;
  const lines = active?.lines ?? fallbackLines;
  const digits = String(lines.length).length;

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
      {truncated && (
        <p className="text-preview-notice">
          원본이 더 길어 앞부분만 표시합니다.
        </p>
      )}
      {active?.skippedReason && (
        <p className="text-preview-notice">
          파일 크기가 크거나 긴 줄이 있어 문법 강조를 생략했습니다.
        </p>
      )}
      <pre
        className={wrap ? "code-view code-wrap" : "code-view"}
        data-format={format}
        data-digits={digits > 3 ? digits : undefined}
      >
        <CodeLines lines={lines} />
      </pre>
    </div>
  );
}
