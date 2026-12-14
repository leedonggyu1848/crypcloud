import type {
  Definition,
  FootnoteDefinition,
  Heading,
  Node,
  Parent,
  Root,
} from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { slugifyHeading } from "./markdownSanitize";

export type TocEntry = {
  id: string;
  depth: Heading["depth"];
  text: string;
};

export type FootnoteEntry = {
  id: string;
  number: number;
  node: FootnoteDefinition;
};

export type ParsedMarkdown = {
  tree: Root;
  headings: TocEntry[];
  headingIds: WeakMap<Heading, string>;
  definitions: Map<string, Definition>;
  footnotes: FootnoteEntry[];
  footnoteNumbers: Map<string, number>;
};

export function plainNodeText(node: Node): string {
  if ("value" in node && typeof node.value === "string") {
    return node.type === "html" ? "" : node.value;
  }
  if ("alt" in node && typeof node.alt === "string") return node.alt;
  if ("children" in node && Array.isArray(node.children)) {
    return (node as Parent).children.map(plainNodeText).join("");
  }
  return "";
}

type Collector = {
  headings: TocEntry[];
  headingIds: WeakMap<Heading, string>;
  slugCounts: Map<string, number>;
  definitions: Map<string, Definition>;
  footnoteDefs: Map<string, FootnoteDefinition>;
  footnoteOrder: string[];
};

function registerHeading(node: Heading, state: Collector) {
  const text = plainNodeText(node).trim();
  const base = slugifyHeading(text);
  const count = (state.slugCounts.get(base) ?? 0) + 1;
  state.slugCounts.set(base, count);
  const id = count === 1 ? base : `${base}-${count}`;
  state.headingIds.set(node, id);
  state.headings.push({ id, depth: node.depth, text: text || id });
}

function recordFootnoteRef(identifier: string, state: Collector) {
  const key = identifier.toLowerCase();
  if (!state.footnoteOrder.includes(key)) state.footnoteOrder.push(key);
}

function visitNode(node: Node, state: Collector) {
  if (node.type === "heading") registerHeading(node as Heading, state);
  else if (node.type === "definition") {
    const def = node as Definition;
    const key = def.identifier.toLowerCase();
    if (!state.definitions.has(key)) state.definitions.set(key, def);
  } else if (node.type === "footnoteDefinition") {
    const def = node as FootnoteDefinition;
    const key = def.identifier.toLowerCase();
    if (!state.footnoteDefs.has(key)) state.footnoteDefs.set(key, def);
  } else if (node.type === "footnoteReference") {
    const ref = node as { identifier: string };
    recordFootnoteRef(ref.identifier, state);
  }
  if ("children" in node && Array.isArray(node.children)) {
    for (const child of (node as Parent).children) visitNode(child, state);
  }
}

function buildFootnotes(state: Collector) {
  const footnotes: FootnoteEntry[] = [];
  const footnoteNumbers = new Map<string, number>();
  for (const key of state.footnoteOrder) {
    const def = state.footnoteDefs.get(key);
    if (!def) continue;
    const number = footnotes.length + 1;
    footnoteNumbers.set(key, number);
    footnotes.push({ id: key, number, node: def });
  }
  for (const [key, def] of state.footnoteDefs) {
    if (footnoteNumbers.has(key)) continue;
    const number = footnotes.length + 1;
    footnoteNumbers.set(key, number);
    footnotes.push({ id: key, number, node: def });
  }
  return { footnotes, footnoteNumbers };
}

/** Parses CommonMark + GFM Markdown into an AST with TOC, definitions, and footnotes. */
export function parseMarkdown(text: string): ParsedMarkdown {
  const tree = fromMarkdown(text, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  });
  const state: Collector = {
    headings: [],
    headingIds: new WeakMap(),
    slugCounts: new Map(),
    definitions: new Map(),
    footnoteDefs: new Map(),
    footnoteOrder: [],
  };
  visitNode(tree, state);
  const { footnotes, footnoteNumbers } = buildFootnotes(state);
  return {
    tree,
    headings: state.headings,
    headingIds: state.headingIds,
    definitions: state.definitions,
    footnotes,
    footnoteNumbers,
  };
}
