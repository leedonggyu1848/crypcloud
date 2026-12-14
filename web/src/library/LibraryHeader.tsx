import type { headerProps } from "./viewProps";
import { ActionSlot } from "./ActionSlot";

import type { WorkspaceState } from "./useWorkspace";
import {
  ChevronRight,
  List,
  LayoutGrid,
  FolderPlus,
  Lock,
  LockOpen,
  SquareCheck,
  X,
  Trash2,
  RotateCcw,
} from "lucide-react";
import { size } from "./library";
import {
  canTrashOrRestoreSelection,
  clearEntrySelection,
  openNewFolderDialog,
  selectableKeys,
  setGridLayout,
  trashOrRestoreSelection,
} from "./libraryActions";

type HeaderState = ReturnType<typeof headerProps>;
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

function TrashSelection({
  state,
  batch,
  count,
}: {
  state: HeaderState;
  batch: WorkspaceState["items"];
  count: number;
}) {
  const { busy, trash } = state;
  return (
    <button
      title={trash ? "복원" : "휴지통 이동"}
      aria-label={batch.length + "개 " + (trash ? "복원" : "휴지통 이동")}
      disabled={!canTrashOrRestoreSelection(batch, count, busy)}
      onClick={() => trashOrRestoreSelection(batch, count, state)}
    >
      {trash ? <RotateCcw /> : <Trash2 />}
    </button>
  );
}
function Selection(state: HeaderState) {
  const { hasNextPage, multi, items, mark, busy, selected, trash } = state;
  if (!multi) return null;
  const keys = selectableKeys(items, state.dirs, trash);
  const count = keys.filter((id) => selected.has(id)).length;
  const batch = items.filter((f) => selected.has(f.id));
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
      <ActionSlot name="Selection" />
      <TrashSelection state={state} batch={batch} count={count} />
    </div>
  );
}
function Toolbar({ state }: { state: HeaderState }) {
  const { grid, trash, busy } = state;
  return (
    <div className="actions flex">
      <button
        title="목록 보기"
        aria-pressed={!grid}
        onClick={() => setGridLayout(false)}
      >
        <List />
      </button>
      <button
        title="격자 보기"
        aria-pressed={grid}
        onClick={() => setGridLayout(true)}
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
            onClick={() => openNewFolderDialog(state)}
          >
            <FolderPlus />새 폴더
          </button>
        </>
      )}
      <ActionSlot name="Toolbar" />
    </div>
  );
}
export function LibraryHeader(state: HeaderState) {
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
    controls,
  } = state;
  return (
    <>
      <Capacity {...state} />
      <div className="path">
        <button data-drop-folder="" onClick={() => nav("")}>
          내 저장소
        </button>
        {trail.map((f) => (
          <div className="flex" key={f.id}>
            <ChevronRight />
            <button
              data-drop-folder={f.id}
              disabled={trash}
              onClick={() => nav(f.id)}
            >
              {f.name}
            </button>
          </div>
        ))}
      </div>
      <div className="tools flex">
        <h2>{filter.title}</h2>
        <small>
          {items.length}개{state.hasNextPage ? "+" : ""}
        </small>
        {(!!items.length || (trash && !!state.dirs.length) || multi) && (
          <button
            title={multi ? "선택 해제" : "선택"}
            disabled={busy}
            onClick={() => {
              if (multi) clearEntrySelection(state);
              else {
                toggle(true);
                mark(new Set());
              }
            }}
          >
            {multi ? <X /> : <SquareCheck />}
          </button>
        )}
        {input}
      </div>
      {controls(busy)}
      <Toolbar state={state} />
      <Selection {...state} />
    </>
  );
}
