import { OpenLock } from "./OpenLock";
import type { headerProps } from "./viewProps";
import { ActionSlot } from "./ActionSlot";
import { useDisclosure } from "./useDisclosure";
import { isInternalFileDrag } from "./fileDrag";

import type { WorkspaceState } from "./useWorkspace";
import {
  ChevronRight,
  HardDrive,
  Ellipsis,
  ChevronsLeft,
  List,
  LayoutGrid,
  FolderPlus,
  Lock,
  KeyRound,
  SquareCheck,
  X,
  Trash2,
  RotateCcw,
} from "lucide-react";
import { keyAction, size } from "./library";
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

function keyControl(opened: boolean, data: HeaderState["data"]) {
  if (opened)
    return { action: "키 잠금", icon: <OpenLock />, status: "잠금 해제됨" };
  if (!data) return { action: "키 확인 중", icon: <KeyRound />, status: "" };
  return {
    action: keyAction(data),
    icon: data.keyCheck ? <Lock /> : <KeyRound />,
    status: data.keyCheck ? "잠김" : "미설정",
  };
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
  const { action, icon, status } = keyControl(opened, data);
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
        disabled={busy || (!opened && !data)}
        title={action}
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
        {icon}
        {action}
      </button>
      <span className="sr-only" id="key-state">
        {status}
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

function Breadcrumbs({
  nav,
  trail,
  trash,
}: Pick<HeaderState, "nav" | "trail" | "trash">) {
  const { expanded, panelId, toggle, open } = useDisclosure();
  const current = trail.at(-1);
  const visible = expanded ? trail : trail.slice(-2);
  return (
    <nav
      className="path"
      aria-label="폴더 경로"
      data-expanded={expanded}
      data-nested={trail.length > 1}
    >
      <button
        data-drop-folder=""
        aria-label="내 저장소"
        title="내 저장소"
        onClick={() => nav("")}
      >
        <HardDrive />
        <span>내 저장소</span>
      </button>
      {trail.length > 2 && (
        <button
          {...toggle}
          className="path-toggle"
          title={expanded ? "경로 접기" : "전체 경로 보기"}
          onDragEnter={(event) => {
            if (isInternalFileDrag(event.dataTransfer)) open();
          }}
        >
          {expanded ? <ChevronsLeft /> : <Ellipsis />}
        </button>
      )}
      <div id={panelId} className="crumbs">
        {visible.map((f) => (
          <div className="flex" key={f.id}>
            <ChevronRight />
            <button
              data-drop-folder={f.id}
              title={f.name}
              aria-current={current?.id === f.id ? "location" : undefined}
              disabled={trash}
              onClick={() => nav(f.id)}
            >
              <span>{f.name}</span>
            </button>
          </div>
        ))}
      </div>
    </nav>
  );
}

export function LibraryHeader(state: HeaderState) {
  const { nav, trail, trash, filter, items, busy, input, controls } = state;
  return (
    <>
      <div className="library-top">
        <Breadcrumbs key={state.folder} nav={nav} trail={trail} trash={trash} />
        <Capacity {...state} />
        {state.data && (state.isFetching || state.validating) && (
          <progress
            className="library-refresh"
            aria-label="파일 목록 확인 중"
          />
        )}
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
