import type { headerProps } from "./viewProps";
import { ActionSlot } from "./ActionSlot";

import type { WorkspaceState } from "./useWorkspace";
import {
  ChevronRight,
  HardDrive,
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
  toggleGridLayout,
  trashOrRestoreSelection,
} from "./libraryActions";
import { selectableKeys, visibleSelection } from "./selection";

type HeaderState = ReturnType<typeof headerProps>;
function formatUsage(ratio?: number) {
  if (ratio === undefined) return "—";
  if (ratio > 0 && ratio < 0.001) return "<0.1%";
  if (ratio > 0.999 && ratio < 1) return ">99.9%";
  return `${+(ratio * 100).toFixed(1)}%`;
}

function Capacity({
  data,
  opened,
  busy,
  setOpened,
  mark,
  query,
  notify,
  close,
  show,
}: HeaderState) {
  const ratio = data?.limit ? data.used / data.limit : undefined;
  return (
    <div className="capacity">
      <span>
        <strong>{data ? size(data.used) : "—"}</strong> /{" "}
        {data ? size(data.limit) : "—"}
      </span>
      <progress aria-label="저장 공간" value={ratio} max={1} />
      <span>{formatUsage(ratio)}</span>
      <button
        className="key-state"
        disabled={busy}
        title={opened ? "키 잠금" : "키 관리"}
        aria-describedby="key-state"
        onClick={() => {
          if (!opened) return show("keys");
          setOpened(false);
          mark(new Set());
          query("");
          notify("");
          close();
        }}
      >
        {opened ? <LockOpen /> : <Lock />}
        {opened ? "키 잠금" : "키 관리"}
      </button>
      <span className="sr-only" id="key-state">
        {opened ? "키 열림" : "키 잠김"}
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
  const includesFolder = count > batch.length;
  return (
    <>
      <button
        title={trash ? "복원" : "휴지통 이동"}
        aria-describedby={includesFolder ? "restore-folder-help" : undefined}
        aria-label={batch.length + "개 " + (trash ? "복원" : "휴지통 이동")}
        disabled={!canTrashOrRestoreSelection(batch, count, busy)}
        onClick={() => trashOrRestoreSelection(batch, count, state)}
      >
        {trash ? <RotateCcw /> : <Trash2 />}
      </button>
      {includesFolder && (
        <small id="restore-folder-help" aria-live="polite">
          폴더는 각 항목 오른쪽의 복원 버튼을 이용하세요.
        </small>
      )}
    </>
  );
}
function Selection(state: HeaderState) {
  const { hasNextPage, multi, mark, busy } = state;
  if (!multi) return null;
  const keys = selectableKeys(state);
  const { files, count } = visibleSelection(state);
  return (
    <div className="actions selection-actions flex">
      <label className="check-target">
        <input
          type="checkbox"
          title={
            hasNextPage
              ? "목록을 끝까지 불러온 후 전체 선택할 수 있습니다."
              : "전체 선택"
          }
          aria-label="전체 선택"
          disabled={hasNextPage || busy || !keys.length}
          checked={!!keys.length && count === keys.length}
          ref={(node) => {
            if (node) node.indeterminate = count > 0 && count < keys.length;
          }}
          onChange={(e) => mark(new Set(e.target.checked ? keys : []))}
        />
      </label>
      <span aria-live="polite">{count}개 선택</span>
      <ActionSlot name="Selection" />
      <TrashSelection state={state} batch={files} count={count} />
    </div>
  );
}
function ViewTools({ state }: { state: HeaderState }) {
  const { grid, items, trash, multi, busy, toggle, mark } = state;
  return (
    <div className="view-tools flex">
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
      <button
        title={grid ? "목록 보기" : "격자 보기"}
        onClick={() => toggleGridLayout(grid)}
      >
        {grid ? <List /> : <LayoutGrid />}
      </button>{" "}
    </div>
  );
}

function Toolbar({ state }: { state: HeaderState }) {
  return (
    <div className="actions flex">
      {state.trash ? (
        <span className="badge">30일 보관</span>
      ) : (
        <button
          title="새 폴더"
          className="new-folder"
          disabled={state.busy}
          onClick={() => openNewFolderDialog(state)}
        >
          <FolderPlus />
          <span>새 폴더</span>
        </button>
      )}
      <ActionSlot name="Toolbar" />
    </div>
  );
}

export function LibraryHeader(state: HeaderState) {
  const { nav, trail, trash, filter, items, busy, input, controls } = state;
  return (
    <>
      <div className="library-top">
        <nav className="path" aria-label="폴더 경로">
          <button data-drop-folder="" onClick={() => nav("")}>
            <HardDrive />내 저장소
          </button>
          {trail.map((f) => (
            <div className="flex" key={f.id}>
              <ChevronRight />
              <button
                data-drop-folder={f.id}
                title={f.name}
                disabled={trash}
                onClick={() => nav(f.id)}
              >
                <span>{f.name}</span>
              </button>
            </div>
          ))}
        </nav>
        <Capacity {...state} />
      </div>
      <div className="tools flex">
        <div className="section-heading">
          <h2>{filter.title}</h2>
          <small className="entry-count">
            {state.dirs.length > 0 && (
              <span>폴더 {state.dirs.length}개 · 파일 </span>
            )}
            <span>
              {items.length}개{state.hasNextPage ? "+" : ""}
            </span>
          </small>
        </div>
        <Toolbar state={state} />
      </div>
      <div className="library-controls">
        {input}
        {controls(busy)}
        <ViewTools state={state} />
      </div>
      <Selection {...state} />
    </>
  );
}
