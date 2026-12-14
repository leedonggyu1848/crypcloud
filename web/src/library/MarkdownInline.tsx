import type { ReactNode } from "react";
import type {
  FootnoteReference,
  ImageReference,
  LinkReference,
  PhrasingContent,
} from "mdast";
import type { ParsedMarkdown } from "./markdownAst";
import { classifyImageUrl, classifyLinkUrl } from "./markdownSanitize";

export type MarkdownRenderContext = {
  doc: ParsedMarkdown;
  onJumpHeading: (id: string) => void;
  onJumpFootnote: (id: string) => void;
  onJumpFootnoteRef: (id: string) => void;
};

function MarkdownImage({
  url,
  alt,
  title,
}: {
  url: string | null | undefined;
  alt: string;
  title?: string | null;
}) {
  const target = classifyImageUrl(url);

  if (target.kind === "data") {
    return (
      <img
        className="md-image"
        src={target.src}
        alt={alt}
        title={title ?? undefined}
      />
    );
  }
  if (target.kind === "external") {
    return (
      <span className="md-image-placeholder">
        <span>
          외부 이미지 ({target.host}){alt ? `: ${alt}` : ""}
        </span>
        <small>새 탭에서 열면 외부 서버에 IP 주소가 전달됩니다.</small>
        <button
          type="button"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            window.open(target.src, "_blank", "noopener,noreferrer");
          }}
        >
          이미지 불러오기
        </button>
      </span>
    );
  }
  if (target.kind === "oversized") {
    return (
      <span className="md-image-placeholder">
        내장 이미지가 크기 제한을 초과해 표시하지 않습니다.
        {alt ? ` (${alt})` : ""}
      </span>
    );
  }
  return <span className="md-image-blocked">{alt || "외부 이미지"}</span>;
}

function MarkdownLink({
  url,
  title,
  children,
  onJumpHeading,
}: {
  url: string | null | undefined;
  title?: string | null;
  children: ReactNode;
  onJumpHeading: (id: string) => void;
}) {
  const target = classifyLinkUrl(url);
  if (target.kind === "external") {
    return (
      <a
        href={target.href}
        target="_blank"
        rel="noopener noreferrer"
        title={title ?? undefined}
      >
        {children}
      </a>
    );
  }
  if (target.kind === "anchor") {
    return (
      <button
        type="button"
        className="md-anchor-link"
        title={title ?? undefined}
        onClick={() => onJumpHeading(target.target)}
      >
        {children}
      </button>
    );
  }
  return <span className="md-link-disabled">{children}</span>;
}

function ReferenceLink({
  node,
  ctx,
}: {
  node: LinkReference;
  ctx: MarkdownRenderContext;
}) {
  const def = ctx.doc.definitions.get(node.identifier.toLowerCase());
  const content = <MarkdownInline nodes={node.children} ctx={ctx} />;
  if (!def) return <span className="md-link-disabled">{content}</span>;
  return (
    <MarkdownLink
      url={def.url}
      title={def.title}
      onJumpHeading={ctx.onJumpHeading}
    >
      {content}
    </MarkdownLink>
  );
}

function ReferenceImage({
  node,
  ctx,
}: {
  node: ImageReference;
  ctx: MarkdownRenderContext;
}) {
  const def = ctx.doc.definitions.get(node.identifier.toLowerCase());
  return (
    <MarkdownImage
      url={def?.url}
      alt={node.alt ?? ""}
      title={def?.title ?? null}
    />
  );
}

function FootnoteRef({
  node,
  ctx,
}: {
  node: FootnoteReference;
  ctx: MarkdownRenderContext;
}) {
  const key = node.identifier.toLowerCase();
  const num = ctx.doc.footnoteNumbers.get(key);
  if (!num) return <sup>[{node.label ?? node.identifier}]</sup>;
  return (
    <sup data-fn-ref={key}>
      <button
        type="button"
        className="md-fn-ref"
        aria-label={`각주 ${num}`}
        onClick={() => ctx.onJumpFootnote(key)}
      >
        [{num}]
      </button>
    </sup>
  );
}

function renderFormattedInline(
  node: PhrasingContent,
  ctx: MarkdownRenderContext,
): ReactNode | undefined {
  if (node.type === "text") return node.value;
  if (node.type === "strong")
    return (
      <strong>
        <MarkdownInline nodes={node.children} ctx={ctx} />
      </strong>
    );
  if (node.type === "emphasis")
    return (
      <em>
        <MarkdownInline nodes={node.children} ctx={ctx} />
      </em>
    );
  if (node.type === "delete")
    return (
      <del>
        <MarkdownInline nodes={node.children} ctx={ctx} />
      </del>
    );
  if (node.type === "inlineCode")
    return <code className="md-inline-code">{node.value}</code>;
  if (node.type === "break") return <br />;
  return undefined;
}

function InlineNode({
  node,
  ctx,
}: {
  node: PhrasingContent;
  ctx: MarkdownRenderContext;
}): ReactNode {
  const simple = renderFormattedInline(node, ctx);
  if (simple !== undefined) return simple;
  if (node.type === "link") {
    return (
      <MarkdownLink
        url={node.url}
        title={node.title}
        onJumpHeading={ctx.onJumpHeading}
      >
        <MarkdownInline nodes={node.children} ctx={ctx} />
      </MarkdownLink>
    );
  }
  if (node.type === "linkReference")
    return <ReferenceLink node={node} ctx={ctx} />;
  if (node.type === "image") {
    return (
      <MarkdownImage url={node.url} alt={node.alt ?? ""} title={node.title} />
    );
  }
  if (node.type === "imageReference")
    return <ReferenceImage node={node} ctx={ctx} />;
  if (node.type === "footnoteReference")
    return <FootnoteRef node={node} ctx={ctx} />;
  // Raw HTML nodes are intentionally dropped to prevent XSS.
  return null;
}

export function MarkdownInline({
  nodes,
  ctx,
}: {
  nodes: PhrasingContent[];
  ctx: MarkdownRenderContext;
}) {
  return (
    <>
      {nodes.map((node, index) => (
        <InlineNode key={index} node={node} ctx={ctx} />
      ))}
    </>
  );
}
