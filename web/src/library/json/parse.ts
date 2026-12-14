import { parse, type ValueNode, type ObjectNode } from "@humanwhocodes/momoa";
import type { Row } from "./rows";

// Flat preorder keeps large arrays windowable. Copy values from these offsets,
// including the original spelling of every numeric literal and duplicate key.
function append(
  rows: Row[],
  source: string,
  offset: number,
  node: ValueNode,
  depth = 0,
): Row {
  const { start, end } = node.loc;
  const row: Row = {
    kind: node.type,
    start: offset + start.offset,
    end: offset + end.offset,
    depth,
  };
  const parent = rows.push(row) - 1;
  if (node.type === "Object") {
    row.count = node.members.length;
    appendMembers(rows, source, offset, node, parent);
  } else if (node.type === "Array") {
    row.count = node.elements.length;
    node.elements.forEach(({ value }, i) => {
      const child = append(rows, source, offset, value, depth + 1);
      child.parent = parent;
      child.segment = i;
      child.comma = i + 1 < node.elements.length;
    });
  }
  if (row.count) {
    row.close = rows.length;
    rows.push({
      kind: "Close",
      start: row.end - 1,
      end: row.end,
      depth,
      parent,
    });
  }
  return row;
}

function appendMembers(
  rows: Row[],
  source: string,
  offset: number,
  node: ObjectNode,
  parent: number,
) {
  const seen = new Set<string>();
  node.members.forEach(({ name, value }, i) => {
    const child = append(rows, source, offset, value, rows[parent]!.depth + 1);
    child.parent = parent;
    child.segment = name.type === "Identifier" ? name.name : name.value;
    child.key = source.slice(name.loc.start.offset, name.loc.end.offset);
    child.duplicate = seen.has(child.segment);
    seen.add(child.segment);
    child.comma = i + 1 < node.members.length;
  });
}

function failure(
  error: unknown,
  source: string,
  offset: number,
  index: number,
): Row {
  let line = 1,
    column = 1;
  const message =
    error instanceof Error
      ? error.message.replace(/ \(\d+:\d+\)$/, "")
      : "구문 오류";
  if (message.startsWith("Unexpected end of input")) {
    const lines = source.split(/\r\n?|\n/);
    line = lines.length;
    column = lines.at(-1)!.length + 1;
  } else if (error instanceof Error && "line" in error && "column" in error) {
    line = Number(error.line);
    column = Number(error.column);
  }
  return {
    kind: "Error",
    start: offset,
    end: offset + source.length,
    depth: 0,
    line: index + line,
    error: `${index + line}줄 ${column}열 오류 · ${message}`,
  };
}

export function parseRows(text: string, format: string) {
  const rows: Row[] = [];
  const lines = format === "jsonl" || format === "ndjson";
  const mode = format === "jsonc" || format === "json5" ? format : "json";
  function read(source: string, offset: number, index: number) {
    const before = rows.length;
    try {
      const { body } = parse(source, {
        mode,
        allowTrailingCommas: mode !== "json",
      });
      const row = append(rows, source, offset, body);
      if (lines) {
        row.line = index + 1;
        row.segment = index;
      }
    } catch (error) {
      rows.length = before;
      rows.push(failure(error, source, offset, index));
    }
  }

  if (lines) {
    let offset = 0;
    text.split("\n").forEach((line, index) => {
      if (offset < text.length || !text)
        read(line.replace(/\r$/, ""), offset, index);
      offset += line.length + 1;
    });
  } else read(text, 0, 0);
  return rows;
}
