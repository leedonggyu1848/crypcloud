import type { HighlightedLine } from "./highlightCustom";

export function CodeTokens({ tokens }: { tokens: HighlightedLine }) {
  if (!tokens.length) return <br />;
  return tokens.map((token, index) =>
    token.cls ? (
      <span className={token.cls} key={index}>
        {token.text}
      </span>
    ) : (
      token.text
    ),
  );
}
