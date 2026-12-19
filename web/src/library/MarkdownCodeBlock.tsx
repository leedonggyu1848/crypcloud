import { useHighlightedLines } from "./useHighlightedLines";
import { CodeTokens } from "./CodeTokens";
import { fenceFormat } from "./textFormat";

type Props = {
  code: string;
  lang: string | null | undefined;
};

export function MarkdownCodeBlock({ code, lang }: Props) {
  const format = fenceFormat(lang);
  const { lines } = useHighlightedLines(code, format);

  return (
    <div className="md-code-block">
      <pre className="md-pre" data-format={format ?? undefined}>
        <code>
          {lines.map((tokens, index) => (
            <span className="md-code-line" key={index}>
              <CodeTokens tokens={tokens} />
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}
