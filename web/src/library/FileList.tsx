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
import { EmptyList } from "./EmptyList";
import { category, fileBadges } from "./sections";
import { fileSize, type View } from "./library";
import { openFolderManage, restoreFile, restoreFolder } from "./libraryActions";
import { fileKey, folderKey, toggleSelection } from "./selection";
import * as api from "../api/generated/client";
type ListState = ReturnType<typeof listProps>;
type RowProps = {
  state: ListState;
  menu: ReturnType<typeof useFileListMenu>;
};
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

type Folder = ListState["dirs"][number];
function FolderName({ folder, state }: { folder: Folder; state: ListState }) {
  const { grid, trash, multi, busy, nav, selected, mark } = state;
  const key = folderKey(folder);
  const content = (
    <>
      <Tile entry={folder} grid={grid} trash={trash} />
      <b>{folder.name}</b>
    </>
  );
  if (trash && multi)
    return (
      <label className="entry-button" title={folder.name}>
        <input
          type="checkbox"
          aria-label="폴더 선택"
          checked={selected.has(key)}
          disabled={busy}
          onChange={() => mark((previous) => toggleSelection(previous, key))}
        />
        {content}
      </label>
    );
  return (
    <button
      className="entry-button"
      title={folder.name}
      disabled={trash}
      onClick={() => nav(folder.id)}
    >
      {content}
    </button>
  );
}

function FolderRow({ folder, state, menu }: RowProps & { folder: Folder }) {
  const { trash, grid, busy } = state;
  const highlighted =
    menu.isTargetFolder(folder.id) ||
    (trash && state.selected.has(folderKey(folder)));
  return (
    <motion.div
      data-drop-folder={folder.id}
      data-kind="folder"
      className={rowClass(grid, highlighted)}
      whileHover={grid ? { y: -2 } : undefined}
      transition={{ duration: 0.22 }}
      {...menu.handlers({ kind: "folder", folder })}
    >
      <div className="entry-name">
        <FolderName folder={folder} state={state} />
        <Location parent={folder.parentId} state={state} />
      </div>
      <small>{grid ? "폴더" : "—"}</small>
      {!grid && <small className="date">—</small>}
      <ProtectionIcon mode={folder.sealedName ? "ENCRYPTED" : "PLAIN"} folder />
      {trash ? (
        <button
          title="폴더 복원"
          disabled={busy || folder.nameState === "pending"}
          onClick={() => restoreFolder(folder, state)}
        >
          <RotateCcw />
        </button>
      ) : (
        <button
          className="manage-folder"
          title="폴더 관리"
          disabled={busy}
          onClick={() => openFolderManage(folder, state)}
        >
          <Ellipsis />
        </button>
      )}
    </motion.div>
  );
}

function Tile({
  entry,
  grid,
  trash,
}: {
  entry: Folder | View;
  grid: boolean;
  trash: boolean;
}) {
  const file = "mode" in entry ? entry : undefined;
  const Icon = file ? category(file).icon : FolderIcon;
  if (!grid) return <Icon />;
  return (
    <span className="tile">
      {file?.mode === "ENCRYPTED" ? (
        <Lock />
      ) : file?.thumbnail && !trash ? (
        <img
          draggable={false}
          alt=""
          src={api.getImageUrl(file.version)}
          loading="lazy"
        />
      ) : (
        <Icon />
      )}
    </span>
  );
}

export function FileList(state: ListState) {
  const { items, dirs, grid } = state;
  const count = dirs.length + items.length;
  const { ref, style, start, end } = useWindowedRows(count);
  const menu = useFileListMenu(state);
  const { box, handlers } = useBoxSelection(state);
  return (
    <section
      aria-label="파일 목록"
      className="file-list"
      tabIndex={-1}
      {...handlers}
      onClickCapture={menu.onClickCapture}
      {...menu.handlers({ kind: "empty" })}
    >
      {!count && <EmptyList state={state} />}
      {!grid && count > 0 && (
        <div className="row head">
          <span>이름</span>
          <span>크기</span>
          <span className="date">수정일</span>
          <span>보호</span>
        </div>
      )}
      <section ref={ref} style={style} className={grid ? "cards" : "rows"}>
        <div className="dirs">
          {dirs.slice(start, end).map((folder) => (
            <FolderRow
              key={folder.id}
              folder={folder}
              state={state}
              menu={menu}
            />
          ))}
        </div>
        {items
          .slice(
            Math.max(0, start - dirs.length),
            Math.max(0, end - dirs.length),
          )
          .map((f) => (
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

function FileName({ name }: { name: string }) {
  const suffix = name.match(/^.+(\.[a-z0-9]{1,8})$/i)?.[1] ?? "";
  return (
    <b>
      <span className="truncate">
        {name.slice(0, name.length - suffix.length)}
      </span>
      {suffix}
    </b>
  );
}

function FileRow({ f, state, menu }: RowProps & { f: View }) {
  const { trash, grid, busy, multi, selected } = state;
  const checked = selected.has(fileKey(f));
  const name = fileBadges(f) + f.display;
  const highlighted = menu.isTargetFile(f.id) || (!multi && checked);
  return (
    <motion.article
      data-drag-file={f.id}
      data-kind={category(f).id}
      className={rowClass(grid, highlighted)}
      whileHover={grid ? { y: -2 } : undefined}
      transition={{ duration: 0.22 }}
      {...menu.handlers({ kind: "file", file: f })}
    >
      <div className="entry-name">
        <button
          disabled={entryDisabled(state)}
          aria-pressed={multi ? checked : undefined}
          aria-label={name}
          className="entry-button filename"
          title={f.display}
          onClick={() => selectFileEntry(f, state)}
        >
          {multi && (checked ? <SquareCheck /> : <Square />)}
          <Tile entry={f} grid={grid} trash={trash} />
          <FileName name={name} />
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
