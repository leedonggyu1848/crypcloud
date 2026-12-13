import { restoreDirectory } from "./folderNames";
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
  Download,
} from "lucide-react";
import { size, icons, category, type View } from "./library";
import * as api from "../api/generated/client";
function TrashFolder({ state, id }: { state: WorkspaceState; id: string }) {
  const key = "folder:" + id;
  return (
    <input
      type="checkbox"
      aria-label="폴더 선택"
      checked={state.selected.has(key)}
      disabled={state.busy}
      onChange={() =>
        state.mark((previous) => {
          const next = new Set(previous);
          if (!next.delete(key)) next.add(key);
          return next;
        })
      }
    />
  );
}
function Location({
  parent,
  state,
}: {
  parent: string | null;
  state: WorkspaceState;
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

function Directories(state: WorkspaceState) {
  const { dirs, trash, nav, busy, run, edit, show } = state;
  const { ref, style, visible } = useWindowedRows(dirs);
  return (
    <>
      {" "}
      <section ref={ref} style={style} className="dirs">
        {visible.map((f) => (
          <div key={f.id}>
            <div className="entry-name">
              <button disabled={trash} onClick={() => nav(f.id)}>
                <FolderIcon />
                {f.sealedName && <Lock aria-label="폴더명 암호화" />}
                <b>{f.name}</b>
              </button>
              <Location parent={f.parentId} state={state} />
            </div>
            {trash && state.multi && <TrashFolder state={state} id={f.id} />}
            {trash ? (
              <button
                title="폴더 복원"
                disabled={busy || f.nameState === "pending"}
                onClick={() =>
                  run((signal) => restoreDirectory(f, state.folders, signal))
                }
              >
                <RotateCcw />
              </button>
            ) : (
              <button
                title="폴더 관리"
                disabled={busy}
                onClick={() => {
                  edit(f.id);
                  show("폴더 관리");
                }}
              >
                <Ellipsis />
              </button>
            )}
          </div>
        ))}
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
  const Icon = icons[category(f)]!;
  return (
    <>
      {" "}
      {grid ? (
        <div className="tile">
          {f.mode === "ENCRYPTED" ? (
            <Lock />
          ) : f.thumbnail && !trash ? (
            <img alt="" src={api.getImageUrl(f.version)} loading="lazy" />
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
}: WorkspaceState) {
  if (!data || sorting || (vaultSearch && index.status === "syncing"))
    return "불러오는 중…";
  if (search) return "검색 결과가 없습니다.";
  return trash ? "휴지통이 비어 있습니다." : "표시할 파일이 없습니다.";
}

export function FileList(state: WorkspaceState) {
  const {
    items,
    dirs,
    trash,
    grid,
    busy,
    multi,
    selected,
    mark,
    pick,
    show,
    run,
    save,
  } = state;
  const { ref, style, visible } = useWindowedRows(items);
  const status = state.vaultSearch ? state.index.status : "idle";
  return (
    <>
      <Directories {...state} />{" "}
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
        {visible.map((f) => {
          return (
            <motion.article
              key={f.id}
              className={grid ? "card" : "row"}
              whileHover={grid ? { y: -4 } : undefined}
              transition={{ duration: 0.22 }}
            >
              <div className="entry-name">
                <button
                  disabled={busy || (trash && !multi)}
                  aria-pressed={multi ? selected.has(f.id) : undefined}
                  className="filename"
                  onClick={() => {
                    if (multi) {
                      mark((current) => {
                        const next = new Set(current);
                        if (!next.delete(f.id)) next.add(f.id);
                        return next;
                      });
                      return;
                    }
                    pick(f);
                    show("파일 정보");
                  }}
                >
                  {multi && (selected.has(f.id) ? <SquareCheck /> : <Square />)}
                  <Tile file={f} grid={grid} trash={trash} />{" "}
                  <b>
                    {f.favorite ? "★ " : ""}
                    {f.display}
                  </b>
                </button>
                <Location parent={f.folderId} state={state} />
              </div>
              <small>{size(f.size)}</small>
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
                  onClick={() =>
                    run(
                      () => api.restore(f.id, { revision: f.revision }),
                      false,
                      [f],
                    )
                  }
                >
                  <RotateCcw />
                </button>
              ) : (
                <button
                  title="다운로드"
                  className="download"
                  disabled={busy}
                  onClick={() => save(f)}
                >
                  <Download />
                </button>
              )}
            </motion.article>
          );
        })}
      </section>
    </>
  );
}
