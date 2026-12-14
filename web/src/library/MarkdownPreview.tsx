import { useMemo, useRef, useState } from "react";
import { Code2, FileText } from "lucide-react";
import { CodePreview } from "./CodePreview";
import { parseMarkdown, type ParsedMarkdown, type TocEntry } from "./markdownAst";
import { MarkdownBlocks, MarkdownFootnotes } from "./MarkdownBlocks";
import type { MarkdownRenderContext } from "./MarkdownInline";
import "./textPreview.css";

type Props = {
  text: string;
  truncated: boolean;
};

function safeParse(text: string): ParsedMarkdown | null {
  try {
    return parseMarkdown(text);
  } catch {
    return null;
  }
}

function TableOfContents({
  headings,
  onSelect,
}: {
  headings: TocEntry[];
  onSelect: (id: string) => void;
}) {
  if (headings.length < 2) return null;
  const minDepth = Math.min(...headings.map((h) => h.depth));
  return (
    <nav className="md-toc" aria-label="목차">
      <strong className="md-toc-title">목차</strong>
      <ul>
        {headings.map((entry) => (
          <li
            key={entry.id}
            data-level={Math.min(entry.depth - minDepth, 4)}
          >
            <button type="button" onClick={() => onSelect(entry.id)}>
              {entry.text}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function scrollTarget(
  root: HTMLElement | null,
  attr: string,
  value: string,
) {
  if (!root) return;
  const escaped =
    typeof CSS !== "undefined" && typeof CSS.escape === "function"
      ? CSS.escape(value)
      : value.replace(/["\\]/g, "\\$&");
  const el = root.querySelector(`[${attr}="${escaped}"]`);
  el?.scrollIntoView({ behavior: "smooth", block: "start" });
}

export default function MarkdownPreview({ text, truncated }: Props) {
  const [mode, setMode] = useState<"formatted" | "source">("formatted");
  const bodyRef = useRef<HTMLDivElement>(null);
  const parsed = useMemo(() => safeParse(text), [text]);

  const ctx: MarkdownRenderContext | null = useMemo(() => {
    if (!parsed) return null;
    return {
      doc: parsed,
      onJumpHeading: (id) => scrollTarget(bodyRef.current, "data-heading-id", id),
      onJumpFootnote: (id) => scrollTarget(bodyRef.current, "data-fn-def", id),
      onJumpFootnoteRef: (id) =>
        scrollTarget(bodyRef.current, "data-fn-ref", id),
    };
  }, [parsed]);

  return (
    <div className="text-preview markdown-preview">
      <div className="text-preview-bar">
        <span className="text-preview-badge">MD</span>
        <div className="text-preview-modes" role="group" aria-label="보기 방식">
          <button
            type="button"
            aria-pressed={mode === "formatted"}
            onClick={() => setMode("formatted")}
          >
            <FileText />
            서식 보기
          </button>
          <button
            type="button"
            aria-pressed={mode === "source"}
            onClick={() => setMode("source")}
          >
            <Code2 />
            원문 보기
          </button>
        </div>
      </div>

      {mode === "source" ? (
        <CodePreview text={text} format="md" truncated={truncated} />
      ) : (
        <>
          {truncated && (
            <p className="text-preview-notice">
              원본이 더 길어 앞부분만 표시합니다.
            </p>
          )}
          {parsed && ctx ? (
            <div className="md-layout" ref={bodyRef}>
              <TableOfContents
                headings={parsed.headings}
                onSelect={ctx.onJumpHeading}
              />
              <article className="md-body">
                <MarkdownBlocks nodes={parsed.tree.children} ctx={ctx} />
                <MarkdownFootnotes footnotes={parsed.footnotes} ctx={ctx} />
              </article>
            </div>
          ) : (
            <pre>{text}</pre>
          )}
        </>
      )}
    </div>
  );
}
