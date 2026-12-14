import { useEffect, useMemo, useState } from "react";
import { splitPlainLines, type HighlightedLine } from "./highlightCustom";
import { highlightAsync } from "./highlightClient";
import { fenceFormat } from "./textFormat";

type Props = {
  code: string;
  lang: string | null | undefined;
};

type State = {
  key: string;
  lines: HighlightedLine[];
};

export function MarkdownCodeBlock({ code, lang }: Props) {
  const format = useMemo(() => fenceFormat(lang), [lang]);
  const fallback = useMemo(() => splitPlainLines(code), [code]);
  const requestKey = `${format ?? ""}\0${code}`;
  const [state, setState] = useState<State | null>(null);

  useEffect(() => {
    if (!format) return undefined;
    let cancelled = false;
    void highlightAsync(code, format).then((result) => {
      if (!cancelled) setState({ key: requestKey, lines: result.lines });
      return result;
    });
    return () => {
      cancelled = true;
    };
  }, [code, format, requestKey]);

  const lines = state?.key === requestKey ? state.lines : fallback;

  return (
    <div className="md-code-block">
      {format && <span className="md-code-lang">{format}</span>}
      <pre className="md-pre" data-format={format ?? undefined}>
        <code>
          {lines.map((tokens, index) => (
            <span className="md-code-line" key={index}>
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
      </pre>
    </div>
  );
}
