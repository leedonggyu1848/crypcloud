import type { WorkspaceState } from "./useWorkspace";
import {
  ChevronRight,
  Search,
  List,
  LayoutGrid,
  FolderPlus,
  Upload,
  Lock,
  LockOpen,
  SquareCheck,
  X,
  Trash2,
  RotateCcw,
} from "lucide-react";
import { useLayout, size, sections } from "./library";
import * as api from "../api/generated/client";
function Wave() {
  return (
    <svg
      className="wave"
      preserveAspectRatio="none"
      viewBox="0 0 700 150"
      aria-hidden
    >
      {Array.from({ length: 48 }, (_, i) => {
        const t = i / 48;
        return (
          <path
            key={i}
            d={`M0 ${78 + t * 97} C130 ${136 + 60 * t} 198 ${7 + 225 * t} 335 ${69 + 60 * t} S490 ${-42 + 233 * t} 612 ${26 + 113 * t} Q660 ${54 + 70 * t} 710 ${22 + 104 * t}`}
            stroke="currentColor"
            fill="none"
            opacity={0.64 - 0.5 * t}
            strokeWidth=".8"
          />
        );
      })}
    </svg>
  );
}
function Capacity({ data, opened }: Pick<WorkspaceState, "data" | "opened">) {
  return (
    <>
      {" "}
      <div className="hero">
        <Wave />

        <div>
          <span
            className="key-state"

            title={opened ? "로컬 키 사용 중" : "로컬 키 잠김"}
          >
            <span className="sr-only">
              {opened ? "로컬 키 사용 중" : "로컬 키 잠김"}
            </span>
            {opened ? <LockOpen /> : <Lock />}
          </span>
          <strong>{size(data?.used || 0)}</strong>{" "}
          <small>/ {size(data?.limit || 0)}</small>
        </div>
        <progress
          aria-label="저장 공간"
          value={data?.used || 0}
          max={data?.limit || 1}
        />
      </div>
    </>
  );
}
function Selection({
  hasNextPage,
  multi,
  items,
  mark,
  busy,
  selected,
  trash,
  run,
  toggle,
}: Pick<
  WorkspaceState,
  | "hasNextPage"
  | "multi"
  | "items"
  | "mark"
  | "busy"
  | "selected"
  | "trash"
  | "run"
  | "toggle"
>) {
  if (!multi) return null;
  const batch = items.filter((f) => selected.has(f.id));
  return (
    <div className="actions flex">
      <input
        type="checkbox"
        title="전체 선택"
        aria-label="전체 선택"
        disabled={hasNextPage || busy || !items.length}
        checked={!!items.length && batch.length === items.length}
        ref={(node) => {
          if (node)
            node.indeterminate =
              batch.length > 0 && batch.length < items.length;
        }}
        onChange={(e) =>
          mark(new Set(e.target.checked ? items.map((f) => f.id) : []))
        }
      />
      <span>{batch.length}개</span>
      <button
        title={trash ? "복원" : "휴지통 이동"}
        aria-label={batch.length + "개 " + (trash ? "복원" : "휴지통 이동")}
        disabled={busy || batch.length === 0}
        onClick={() => {
          if (
            !trash &&
            !window.confirm(batch.length + "개 파일을 휴지통으로 이동할까요?")
          )
            return;
          void run(async (signal) => {
            for (let i = 0; i < batch.length; i += 500) {
              signal.throwIfAborted();
              await api.trashBatch(
                batch
                  .slice(i, i + 500)
                  .map(({ id, revision }) => ({ id, revision })),
                { restore: trash },
                { signal },
              );
            }
            toggle(false);
            mark(new Set());
          });
        }}
      >
        {trash ? <RotateCcw /> : <Trash2 />}
      </button>
    </div>
  );
}
export function LibraryHeader(state: WorkspaceState) {
  const {
    nav,
    trail,
    trash,
    filter,
    items,
    busy,
    toggle,
    multi,
    mark,
    input,
    search,
    query,
    grid,
    show,
    data,
    start,
  } = state;
  return (
    <>
      <Capacity {...state} />{" "}
      <div className="path">
        <button onClick={() => nav("")}>내 저장소</button>
        {trail.map((f) => (
          <div className="flex" key={f.id}>
            <ChevronRight />
            <button disabled={trash} onClick={() => nav(f.id)}>
              {f.name}
            </button>
          </div>
        ))}
      </div>
      <div className="tools flex">
        <h2>{sections[filter]}</h2>
        <small>
          {items.length}개{state.hasNextPage ? "+" : ""}
        </small>
        {(!!items.length || multi) && (
          <button
            title={multi ? "선택 해제" : "선택"}
            disabled={busy}
            onClick={() => {
              toggle(!multi);
              mark(new Set());
            }}
          >
            {multi ? <X /> : <SquareCheck />}
          </button>
        )}
        <label className="search flex">
          <Search />
          <input
            ref={input}
            value={search}
            onChange={(e) => query(e.target.value)}
            placeholder={trash ? "휴지통 검색" : "현재 폴더 검색"}
          />
          <kbd>/</kbd>
        </label>
      </div>
      <div className="actions flex">
        <button
          title="목록 보기"
          aria-pressed={!grid}
          onClick={() => useLayout.setState({ grid: false })}
        >
          <List />
        </button>
        <button
          title="격자 보기"
          aria-pressed={grid}
          onClick={() => useLayout.setState({ grid: true })}
        >
          <LayoutGrid />
        </button>
        {trash ? (
          <span className="badge">30일 보관</span>
        ) : (
          <>
            <button
              className="ml-auto"
              disabled={busy}
              onClick={() => show("새 폴더")}
            >
              <FolderPlus />새 폴더
            </button>
            <button
              className="primary upload"
              disabled={busy || !data}
              onClick={() => start([])}
            >
              <Upload />
              업로드
            </button>
          </>
        )}
      </div>
      <Selection {...state} />
    </>
  );
}
