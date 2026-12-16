import { expect, it } from "vitest";
import { parseRows } from "./parse";
import { pathOf, visibleRows, collapseAll } from "./rows";

it("preserves raw numbers, strings and duplicate keys independently of parsed values", () => {
  const text = String.raw`{"x":9007199254740993,"\u0078":1.0,"z":[1e3,-0,"\u2603",false,null]}`;
  const rows = parseRows(text, "json");
  expect(rows.filter((r) => r.duplicate).map((r) => r.key)).toEqual([
    String.raw`"\u0078"`,
  ]);
  expect(
    rows
      .filter((r) => !r.count && r.kind !== "Close")
      .map((r) => text.slice(r.start, r.end)),
  ).toEqual([
    "9007199254740993",
    "1.0",
    "1e3",
    "-0",
    String.raw`"\u2603"`,
    "false",
    "null",
  ]);
  expect(rows[0]?.count).toBe(3);
});

it("keeps paths unambiguous for arrays, empty keys and non-identifier keys", () => {
  const rows = parseRows(
    '{"items":[0,1,2,{"name":{"":["a",{"a.b":42}]}}]}',
    "json",
  );
  const value = rows.find((r) => r.segment === "a.b")!;
  expect(pathOf(rows, value)).toBe('$.items[3].name[""][1]["a.b"]');
  expect(pathOf(rows, rows[0]!)).toBe("$");
});

it("expanding one node keeps nested subtrees folded", () => {
  const rows = parseRows('{"a":[1,2],"b":{},"c":[]}', "json");
  const folded = collapseAll(rows);
  expect(visibleRows(rows, folded)).toEqual([0]);
  folded.delete(0);
  expect(visibleRows(rows, folded)).toEqual([0, 1, 5, 6, 7]);
  expect(visibleRows(rows, new Set())).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
});

it("allows comments and trailing commas only in relaxed modes", () => {
  const text = '/* heading */ {"ключ": 0,}';
  expect(parseRows(text, "json")[0]?.error).toMatch(/1줄 1열/);
  expect(parseRows(text, "jsonc")[1]?.key).toBe('"ключ"');
  const json5 = parseRows("{foo:'test',n:0xFF,}", "json5");
  expect(json5[1]?.kind).toBe("String");
  expect(json5[2]?.kind).toBe("Number");
});

it("reports unexpected tokens and EOF at the original position", () => {
  expect(parseRows('{"a":\n  ]}', "json")[0]?.error).toMatch(/2줄 3열/);
  expect(parseRows('{"a":\r\n  ', "json")[0]?.error).toMatch(/2줄 3열/);
});

it("isolates JSON Lines syntax errors and keeps absolute offsets across CRLF", () => {
  const text = '{}\r\n[1,]\r\n{"a":123}\r\n';
  const rows = parseRows(text, "jsonl");
  expect(rows.map((r) => r.kind)).toEqual([
    "Object",
    "Error",
    "Object",
    "Number",
    "Close",
  ]);
  expect(rows[1]?.error).toMatch(/2줄 4열/);
  expect(pathOf(rows, rows[3]!)).toBe("$[2].a");
  expect(text.slice(rows[3]!.start, rows[3]!.end)).toBe("123");
});
