import { useState, useMemo } from "react";
import { ChevronDown, ChevronRight, Copy } from "lucide-react";
import { visibleRows, foldAt, pathOf, type Row } from "./rows";

type Props = {
  text: string;
  rows: Row[];
  showError: (line: number) => void;
};
const rowHeight = 26;
function valueLabel(row: Row, text: string, collapsed: boolean) {
  if (row.count === undefined) return text.slice(row.start, row.end);
  const pair = row.kind === "Array" ? "[]" : "{}";
  if (!row.count) return pair;
  return collapsed ? `${pair[0]}…${pair[1]} ${row.count}개` : pair[0];
}
function showComma(row: Row, rows: Row[], collapsed: boolean) {
  return row.kind === "Close"
    ? rows[row.parent!]!.comma
    : row.comma && (!row.count || collapsed);
}

function Line({
  text,
  rows,
  showError,
  index,
  collapsed,
  toggle,
  select,
  selected,
}: Props & {
  index: number;
  collapsed: boolean;
  toggle: () => void;
  select: () => void;
  selected: boolean;
}) {
  const row = rows[index]!;
  return (
    <div
      className="json-line"
      style={{ height: rowHeight, paddingInlineStart: row.depth * 18 }}
    >
      {!!row.count && (
        <button
          className="json-fold"
          aria-expanded={!collapsed}
          aria-label={collapsed ? "펼치기" : "접기"}
          onClick={toggle}
        >
          {collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
        </button>
      )}
      {row.kind === "Error" ? (
        <button className="json-warning" onClick={() => showError(row.line!)}>
          {row.error} · {text.slice(row.start, row.end)}
        </button>
      ) : row.kind === "Close" ? (
        text[row.start]
      ) : (
        <button className="json-value" aria-pressed={selected} onClick={select}>
          {row.line && <small>{row.line}줄 </small>}
          {row.key && (
            <>
              <span className="json-key">{row.key}</span>:{" "}
            </>
          )}
          <span data-kind={row.kind}>{valueLabel(row, text, collapsed)}</span>
          {row.duplicate && <small className="json-warning"> 중복 키</small>}
        </button>
      )}
      {showComma(row, rows, collapsed) && ","}
    </div>
  );
}

function Selection({ path, value }: { path: string; value: string }) {
  const [message, report] = useState("");
  async function copy(data: string) {
    try {
      await navigator.clipboard.writeText(data);
      report("복사했습니다.");
    } catch {
      report("복사 권한을 확인하세요.");
    }
  }
  return (
    <div className="flex json-tools">
      <code title={path}>{path}</code>
      <button title="경로 복사" onClick={() => copy(path)}>
        <Copy />
      </button>
      <button onClick={() => copy(value)}>값 복사</button>
      <output>{message}</output>
    </div>
  );
}

type Fold = (folded: Set<number>) => void;

export function FoldMenu({ rows, fold }: { rows: Row[]; fold: Fold }) {
  const maxDepth = useMemo(
    () => rows.reduce((max, r) => Math.max(max, r.depth), 0),
    [rows],
  );
  if (!maxDepth) return null;
  return (
    <select
      aria-label="펼칠 깊이"
      value=""
      onChange={(e) => {
        const depth = e.target.value;
        fold(depth === "all" ? new Set() : foldAt(rows, Number(depth)));
      }}
    >
      <option value="" disabled>
        펼칠 깊이
      </option>
      <option value="0">모두 접기</option>
      <option value="all">모두 펼치기</option>
      {Array.from({ length: maxDepth }, (_, i) => (
        <option key={i} value={i + 1}>
          {i + 1}단계 펼치기
        </option>
      ))}
    </select>
  );
}

export function JsonTree(props: Props & { folded: Set<number>; fold: Fold }) {
  const { text, rows, folded, fold } = props;
  const [selected, select] = useState(0);
  const [start, setStart] = useState(0);
  const indices = useMemo(() => visibleRows(rows, folded), [rows, folded]);
  const first = Math.max(0, Math.min(start, indices.length - 100));
  const last = Math.min(first + 100, indices.length);
  const chosen = rows[selected]!;
  function toggle(index: number) {
    const next = new Set(folded);
    if (!next.delete(index)) next.add(index);
    fold(next);
  }

  return (
    <>
      <div
        className="json-tree"
        onScroll={(e) =>
          setStart(Math.floor(e.currentTarget.scrollTop / rowHeight) - 5)
        }
      >
        <div
          style={{
            paddingTop: first * rowHeight,
            paddingBottom: (indices.length - last) * rowHeight,
          }}
        >
          {indices.slice(first, last).map((index) => (
            <Line
              key={index}
              text={text}
              rows={rows}
              showError={props.showError}
              index={index}
              collapsed={folded.has(index)}
              selected={selected === index}
              toggle={() => toggle(index)}
              select={() => select(index)}
            />
          ))}
        </div>
      </div>
      {chosen.kind !== "Error" && (
        <Selection
          key={selected}
          path={pathOf(rows, chosen)}
          value={text.slice(chosen.start, chosen.end)}
        />
      )}
    </>
  );
}
