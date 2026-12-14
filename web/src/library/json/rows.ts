import type { ValueNode } from "@humanwhocodes/momoa";

export interface Row {
  start: number;
  end: number;
  depth: number;
  kind: ValueNode["type"] | "Error" | "Close";
  parent?: number;
  segment?: number | string;
  key?: string;
  duplicate?: boolean;
  count?: number;
  close?: number;
  comma?: boolean;
  line?: number;
  error?: string;
}

export function pathOf(rows: Row[], selected: Row): string {
  const parts = [];
  for (
    let row: Row | undefined = selected;
    row;
    row = row.parent == null ? undefined : rows[row.parent]
  ) {
    const key = row.segment;
    if (key === undefined) continue;
    parts.push(
      typeof key === "string" && /^[a-zA-Z_$][\w$]*$/.test(key)
        ? "." + key
        : "[" + JSON.stringify(key) + "]",
    );
  }
  return "$" + parts.toReversed().join("");
}

export function visibleRows(rows: Row[], folded: Set<number>) {
  const indices: number[] = [];
  for (let i = 0; i < rows.length; i++) {
    indices.push(i);
    if (folded.has(i)) i = rows[i]!.close ?? i;
  }
  return indices;
}

export function foldAt(rows: Row[], depth: number) {
  const folded = new Set<number>();
  rows.forEach((row, i) => {
    if (row.count && row.depth >= depth) folded.add(i);
  });
  return folded;
}
