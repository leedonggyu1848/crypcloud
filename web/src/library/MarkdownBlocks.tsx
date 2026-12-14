import type { ReactNode } from "react";
import type {
  BlockContent,
  Code,
  DefinitionContent,
  Heading,
  List,
  ListItem,
  Table,
  TableCell,
  TableRow,
} from "mdast";
import type { FootnoteEntry } from "./markdownAst";
import { MarkdownCodeBlock } from "./MarkdownCodeBlock";
import { MarkdownInline, type MarkdownRenderContext } from "./MarkdownInline";

type MarkdownChild = BlockContent | DefinitionContent;

function HeadingNode({
  node,
  ctx,
}: {
  node: Heading;
  ctx: MarkdownRenderContext;
}) {
  const id = ctx.doc.headingIds.get(node);
  const Tag = `h${node.depth}` as const;
  return (
    <Tag data-heading-id={id}>
      <MarkdownInline nodes={node.children} ctx={ctx} />
    </Tag>
  );
}

function ListItemNode({
  node,
  ctx,
}: {
  node: ListItem;
  ctx: MarkdownRenderContext;
}) {
  const task = typeof node.checked === "boolean";
  return (
    <li className={task ? "md-task-item" : undefined}>
      {task && (
        <input
          type="checkbox"
          className="md-task-box"
          checked={Boolean(node.checked)}
          disabled
          aria-label={node.checked ? "완료된 항목" : "미완료 항목"}
        />
      )}
      <div className={task ? "md-task-body" : undefined}>
        <MarkdownBlocks nodes={node.children} ctx={ctx} />
      </div>
    </li>
  );
}

function ListNode({ node, ctx }: { node: List; ctx: MarkdownRenderContext }) {
  const items = node.children.map((item, index) => (
    <ListItemNode key={index} node={item} ctx={ctx} />
  ));
  if (node.ordered) return <ol start={node.start ?? 1}>{items}</ol>;
  return <ul>{items}</ul>;
}

function alignClass(align: Table["align"], index: number): string | undefined {
  const dir = align?.[index];
  if (dir === "left" || dir === "center" || dir === "right") {
    return `md-align-${dir}`;
  }
  return undefined;
}

function TableRowNode({
  row,
  align,
  header,
  ctx,
}: {
  row: TableRow;
  align: Table["align"];
  header: boolean;
  ctx: MarkdownRenderContext;
}) {
  const Cell = header ? "th" : "td";
  return (
    <tr>
      {row.children.map((cell: TableCell, index: number) => (
        <Cell key={index} className={alignClass(align, index)}>
          <MarkdownInline nodes={cell.children} ctx={ctx} />
        </Cell>
      ))}
    </tr>
  );
}

function TableNode({ node, ctx }: { node: Table; ctx: MarkdownRenderContext }) {
  const [head, ...body] = node.children;
  return (
    <div className="md-table-wrap">
      <table>
        {head && (
          <thead>
            <TableRowNode row={head} align={node.align} header ctx={ctx} />
          </thead>
        )}
        {body.length > 0 && (
          <tbody>
            {body.map((row, index) => (
              <TableRowNode
                key={index}
                row={row}
                align={node.align}
                header={false}
                ctx={ctx}
              />
            ))}
          </tbody>
        )}
      </table>
    </div>
  );
}

function BlockNode({
  node,
  ctx,
}: {
  node: MarkdownChild;
  ctx: MarkdownRenderContext;
}): ReactNode {
  if (node.type === "heading") return <HeadingNode node={node} ctx={ctx} />;
  if (node.type === "paragraph") {
    return (
      <p>
        <MarkdownInline nodes={node.children} ctx={ctx} />
      </p>
    );
  }
  if (node.type === "blockquote") {
    return (
      <blockquote>
        <MarkdownBlocks nodes={node.children} ctx={ctx} />
      </blockquote>
    );
  }
  if (node.type === "list") return <ListNode node={node} ctx={ctx} />;
  if (node.type === "code") {
    return (
      <MarkdownCodeBlock
        code={(node as Code).value}
        lang={(node as Code).lang}
      />
    );
  }
  if (node.type === "thematicBreak") return <hr />;
  if (node.type === "table") return <TableNode node={node} ctx={ctx} />;
  // Raw HTML, definitions, and footnote definitions are omitted from normal flow.
  return null;
}

export function MarkdownBlocks({
  nodes,
  ctx,
}: {
  nodes: MarkdownChild[];
  ctx: MarkdownRenderContext;
}) {
  return (
    <>
      {nodes.map((node, index) => (
        <BlockNode key={index} node={node} ctx={ctx} />
      ))}
    </>
  );
}

export function MarkdownFootnotes({
  footnotes,
  ctx,
}: {
  footnotes: FootnoteEntry[];
  ctx: MarkdownRenderContext;
}) {
  if (footnotes.length === 0) return null;
  return (
    <section className="md-footnotes" aria-label="각주">
      <hr />
      <ol>
        {footnotes.map((entry) => (
          <li key={entry.id} data-fn-def={entry.id}>
            <div className="md-fn-body">
              <MarkdownBlocks nodes={entry.node.children} ctx={ctx} />
              <button
                type="button"
                className="md-fn-back"
                aria-label={`각주 ${entry.number} 위치로 돌아가기`}
                onClick={() => ctx.onJumpFootnoteRef(entry.id)}
              >
                ↩
              </button>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
