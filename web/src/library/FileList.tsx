import { useBoxSelection } from "./useBoxSelection";
import type { listProps } from "./viewProps";
import { ActionSlot } from "./ActionSlot";
import { ContextMenu } from "./ContextMenu";
import { useFileListMenu } from "./useFileListMenu";
import { useWindowedRows } from "./useWindowedRows";
import type { WorkspaceState } from "./useWorkspace";
import { ProtectionIcon } from "./ProtectionIcon";
import { motion } from "motion/react";
import {
  Folder as FolderIcon,
  Lock,
  Square,
  SquareCheck,
  RotateCcw,
  Ellipsis,
} from "lucide-react";
import { category, fileBadges } from "./sections";
import { fileSize, type View } from "./library";
import { openFolderManage, restoreFile, restoreFolder } from "./libraryActions";
import { fileKey, folderKey, toggleSelection } from "./selection";
import * as api from "../api/generated/client";
type ListState = ReturnType<typeof listProps>;
type MenuBindings = ReturnType<typeof useFileListMenu>;
function TrashFolder({
  state,
  selectionKey,
}: {
  state: Pick<WorkspaceState, "selected" | "mark" | "busy">;
  selectionKey: string;
}) {
  return (
    <input
      type="checkbox"
      aria-label="폴더 선택"
      checked={state.selected.has(selectionKey)}
      disabled={state.busy}
      onChange={() =>
        state.mark((previous) => toggleSelection(previous, selectionKey))
      }
    />
  );
}
function Location({
  parent,
  state,
}: {
  parent: string | null;
  state: Pick<WorkspaceState, "vaultSearch" | "path" | "nav">;
}) {
  if (!state.vaultSearch) return null;
  const label = state.path(parent);
  return (
    <button
      className="location"
      title={label}
      onClick={() => state.nav(parent ?? "")}
    >
      {label}
    </button>
  );
}

function Directories({
  state,
  menu,
}: {
  state: ListState;
  menu: MenuBindings;
}) {
  const { dirs, trash, nav, busy } = state;
  const { ref, style, visible } = useWindowedRows(dirs);
  return (
    <>
      {" "}
      <section ref={ref} style={style} className="dirs">
        {visible.map((f) => {
          const key = folderKey(f);
          const highlighted =
            menu.isTargetFolder(f.id) || (trash && state.selected.has(key));
          return (
            <div
              key={f.id}
              data-drop-folder={f.id}
              className={highlighted ? "context-selected" : undefined}
              {...menu.handlers({ kind: "folder", folder: f })}
            >
              <div className="entry-name">
                <button disabled={trash} onClick={() => nav(f.id)}>
                  <FolderIcon />
                  {f.sealedName && <Lock aria-label="폴더명 암호화" />}
                  <b>{f.name}</b>
                </button>
                <Location parent={f.parentId} state={state} />
              </div>
              {trash && state.multi && (
                <TrashFolder state={state} selectionKey={key} />
              )}
              {trash ? (
                <button
                  title="폴더 복원"
                  disabled={busy || f.nameState === "pending"}
                  onClick={() => restoreFolder(f, state)}
                >
                  <RotateCcw />
                </button>
              ) : (
                <button
                  title="폴더 관리"
                  disabled={busy}
                  onClick={() => openFolderManage(f, state)}
                >
                  <Ellipsis />
                </button>
              )}
            </div>
          );
        })}
      </section>
    </>
  );
}

function Tile({
  file: f,
  grid,
  trash,
}: {
  file: View;
  grid: boolean;
  trash: boolean;
}) {
  const Icon = category(f).icon;
  return (
    <>
      {" "}
      {grid ? (
        <div className="tile">
          {f.mode === "ENCRYPTED" ? (
            <Lock />
          ) : f.thumbnail && !trash ? (
            <img
              draggable={false}
              alt=""
              src={api.getImageUrl(f.version)}
              loading="lazy"
            />
          ) : (
            <Icon />
          )}
        </div>
      ) : (
        <Icon />
      )}
    </>
  );
}
function emptyMessage({
  data,
  sorting,
  vaultSearch,
  index,
  search,
  trash,
}: Pick<
  WorkspaceState,
  "data" | "sorting" | "vaultSearch" | "index" | "search" | "trash"
>) {
  if (!data || sorting || (vaultSearch && index.status === "syncing"))
    return "불러오는 중…";
  if (search) return "검색 결과가 없습니다.";
  return trash ? "휴지통이 비어 있습니다." : "표시할 파일이 없습니다.";
}

export function FileList(state: ListState) {
  const { items, dirs, grid } = state;
  const { ref, style, visible } = useWindowedRows(items);
  const menu = useFileListMenu(state);
  const { box, handlers } = useBoxSelection(state);
  const status = state.vaultSearch ? state.index.status : "idle";
  return (
    <section
      aria-label="파일 목록"
      className="file-list"
      {...handlers}
      onClickCapture={menu.onClickCapture}
      {...menu.handlers({ kind: "empty" })}
    >
      <Directories state={state} menu={menu} />{" "}
      {status !== "error" && !items.length && !dirs.length && (
        <p className="empty">{emptyMessage(state)}</p>
      )}
      {!grid && items.length > 0 && (
        <div className="row head">
          <span>파일 이름</span>
          <span>크기</span>
          <span className="date">수정일</span>
          <span>보호</span>
        </div>
      )}
      <section ref={ref} style={style} className={grid ? "cards" : "rows"}>
        {visible.map((f) => (
          <FileRow key={f.id} f={f} state={state} menu={menu} />
        ))}
      </section>
      {box && (
        <div
          className="selection-box"
          data-entering-selection={box.entering}
          style={box.style}
        />
      )}
      {menu.activeMenu && (
        <ContextMenu
          key={JSON.stringify(menu.activeMenu.anchor)}
          anchor={menu.activeMenu.anchor}
          items={menu.items}
          label={menu.label}
          onClose={menu.close}
        />
      )}
    </section>
  );
}

function rowClass(grid: boolean, highlighted: boolean) {
  return (grid ? "card" : "row") + (highlighted ? " context-selected" : "");
}

function selectFileEntry(f: View, state: ListState) {
  if (state.multi) {
    state.mark((current) => toggleSelection(current, fileKey(f)));
    return;
  }
  state.pick(f);
  state.show("file");
}

function entryDisabled(state: ListState) {
  return state.busy || (state.trash && !state.multi);
}

function FileRow({
  f,
  state,
  menu,
}: {
  f: View;
  state: ListState;
  menu: MenuBindings;
}) {
  const { trash, grid, busy, multi, selected } = state;
  const checked = selected.has(fileKey(f));
  const highlighted = menu.isTargetFile(f.id) || (!multi && checked);
  return (
    <motion.article
      data-drag-file={f.id}
      className={rowClass(grid, highlighted)}
      whileHover={grid ? { y: -4 } : undefined}
      transition={{ duration: 0.22 }}
      {...menu.handlers({ kind: "file", file: f })}
    >
      <div className="entry-name">
        <button
          disabled={entryDisabled(state)}
          aria-pressed={multi ? checked : undefined}
          className="filename"
          onClick={() => selectFileEntry(f, state)}
        >
          {multi && (checked ? <SquareCheck /> : <Square />)}
          <Tile file={f} grid={grid} trash={trash} />{" "}
          <b>
            {fileBadges(f)}
            {f.display}
          </b>
        </button>
        <Location parent={f.folderId} state={state} />
      </div>
      <small>{fileSize(f)}</small>
      {!grid && (
        <small className="date">
          {new Date(f.modified).toLocaleDateString("ko")}
        </small>
      )}
      <ProtectionIcon mode={f.mode} />
      {trash ? (
        <button
          title="복원"
          disabled={busy}
          onClick={() => restoreFile(f, state)}
        >
          <RotateCcw />
        </button>
      ) : (
        <ActionSlot name="Row" file={f} />
      )}
    </motion.article>
  );
}
