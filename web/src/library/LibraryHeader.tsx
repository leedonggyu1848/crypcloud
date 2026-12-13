import { PurgeButton } from "./PurgeButton";
import { SearchControls } from "./SearchControls";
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
import { changeTrash } from "./trash";

function Capacity({ data, opened }: Pick<WorkspaceState, "data" | "opened">) {
  const ratio = data?.limit ? data.used / data.limit : undefined;
  return (
    <div className="capacity">
      <span>
        <strong>{data ? size(data.used) : "—"}</strong> /{" "}
        {data ? size(data.limit) : "—"}
      </span>
      <progress aria-label="저장 공간" value={ratio} max={1} />
      <span>{ratio === undefined ? "—" : `${+(ratio * 100).toFixed(1)}%`}</span>
      <span className="key-state">
        {opened ? <LockOpen /> : <Lock />}
        {opened ? "로컬 키 사용 중" : "로컬 키 잠김"}
      </span>
    </div>
  );
}

function MoveButton({
  hidden,
  disabled,
  show,
}: {
  hidden: number;
  disabled: boolean;
  show: WorkspaceState["show"];
}) {
  return (
    <>
      <button
        disabled={disabled || hidden > 0}
        aria-describedby={hidden ? "move-hidden" : undefined}
        onClick={() => show("파일 이동")}
      >
        파일 이동
      </button>
      {hidden > 0 && (
        <small id="move-hidden" aria-live="polite">
          선택한 파일 {hidden}개가 보이지 않습니다. 검색어와 필터를 지우거나
          파일을 다시 선택한 후 이동하세요.
        </small>
      )}
    </>
  );
}

function Selection(state: WorkspaceState) {
  const {
    hasNextPage,
    multi,
    items,
    mark,
    busy,
    selected,
    trash,
    run,
    notify,
    toggle,
  } = state;
  if (!multi) return null;
  const keys = items.map((f) => f.id);
  if (trash) keys.push(...state.dirs.map((f) => "folder:" + f.id));
  const count = keys.filter((id) => selected.has(id)).length;
  const batch = items.filter((f) => selected.has(f.id));
  const disabled = busy || !batch.length;
  return (
    <div className="actions flex">
      <input
        type="checkbox"
        title="전체 선택"
        aria-label="전체 선택"
        disabled={hasNextPage || busy || !keys.length}
        checked={!!keys.length && count === keys.length}
        ref={(node) => {
          if (node) node.indeterminate = count > 0 && count < keys.length;
        }}
        onChange={(e) => mark(new Set(e.target.checked ? keys : []))}
      />
      <span>{count}개</span>
      {trash ? (
        <PurgeButton state={state} />
      ) : (
        <MoveButton
          hidden={selected.size - batch.length}
          disabled={disabled}
          show={state.show}
        />
      )}
      <button
        title={trash ? "복원" : "휴지통 이동"}
        aria-label={batch.length + "개 " + (trash ? "복원" : "휴지통 이동")}
        disabled={disabled || count !== batch.length}
        onClick={() => {
          if (
            !trash &&
            !window.confirm(batch.length + "개 파일을 휴지통으로 이동할까요?")
          )
            return;
          void run(
            async (signal) => {
              const result = await changeTrash(batch, trash, signal);
              if (result) {
                const { remaining, unknown } = result;
                mark(new Set(remaining.map((f) => f.id)));
                notify(
                  (signal.aborted ? "취소" : "처리 중단") +
                    " · 완료 " +
                    (batch.length - remaining.length - unknown) +
                    "개 · 남은 항목 " +
                    remaining.length +
                    "개" +
                    (unknown ? " · 확인 필요 " + unknown + "개" : ""),
                );
                if (remaining.length || unknown) return;
              }
              toggle(false);
              mark(new Set());
            },
            false,
            batch,
          );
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
      <Capacity {...state} />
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
        {(!!items.length || (trash && !!state.dirs.length) || multi) && (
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
            placeholder={
              trash
                ? "휴지통 검색"
                : state.vaultSearch
                  ? "전체 저장소 검색"
                  : "현재 폴더 검색"
            }
          />
          <kbd>/</kbd>
        </label>
      </div>
      <SearchControls {...state} />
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
          <>
            <span className="badge">30일 보관</span>
            <PurgeButton state={state} all />
          </>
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
