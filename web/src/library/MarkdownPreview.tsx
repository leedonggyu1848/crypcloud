import { useMemo, useRef, useState } from "react";
import { Code2, FileText } from "lucide-react";
import { CodePreview } from "./CodePreview";
import {
  parseMarkdown,
  type ParsedMarkdown,
  type TocEntry,
} from "./markdownAst";
import { MarkdownBlocks, MarkdownFootnotes } from "./MarkdownBlocks";
import type { MarkdownRenderContext } from "./MarkdownInline";
import "./textPreview.css";

type Props = {
  text: string;
  truncated: boolean;
};

function safeParse(text: string): ParsedMarkdown | null {
  // The GFM parser and the React document tree both run on the UI thread.
  if (text.length > 32_768 || text.split(/\r\n?|\n/).length > 1_000)
    return null;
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
          <li key={entry.id} data-level={Math.min(entry.depth - minDepth, 4)}>
            <button type="button" onClick={() => onSelect(entry.id)}>
              {entry.text}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function scrollTarget(root: HTMLElement | null, attr: string, value: string) {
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
  const parsed = useMemo(() => safeParse(text), [text]);
  if (!parsed)
    return (
      <>
        <p>문서가 크거나 서식을 읽을 수 없어 원문으로 표시합니다.</p>
        <CodePreview text={text} format="md" truncated={truncated} />
      </>
    );

  return (
    <div className="text-preview markdown-preview">
      <div className="text-preview-bar">
        <span className="text-preview-badge">MD</span>
        <fieldset className="text-preview-modes" aria-label="보기 방식">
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
        </fieldset>
      </div>

      {mode === "source" ? (
        <CodePreview text={text} format="md" truncated={truncated} />
      ) : (
        <FormattedDocument parsed={parsed} />
      )}
    </div>
  );
}

function FormattedDocument({ parsed }: { parsed: ParsedMarkdown }) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const ctx: MarkdownRenderContext = {
    doc: parsed,
    onJumpHeading: (id) => scrollTarget(bodyRef.current, "data-heading-id", id),
    onJumpFootnote: (id) => scrollTarget(bodyRef.current, "data-fn-def", id),
    onJumpFootnoteRef: (id) => scrollTarget(bodyRef.current, "data-fn-ref", id),
  };
  return (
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
  );
}
