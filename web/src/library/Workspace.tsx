import { MotionConfig } from "motion/react";
import { Layers, PanelLeft, Lock, KeyRound, LogOut, X } from "lucide-react";
import { usePercent, useWorkspace, type WorkspaceState } from "./useWorkspace";
import { useLayout, sections, icons } from "./library";
import { LibraryHeader } from "./LibraryHeader";
import { FileList } from "./FileList";
import { WorkspaceDialog } from "./WorkspaceDialog";
function Sidebar({
  admin,
  compact,
  filter,
  nav,
  folder,
  busy,
  opened,
  setOpened,
  query,
  mark,
  close,
  show,
  control,
  logout,
}: { admin: boolean } & Pick<
  WorkspaceState,
  | "compact"
  | "filter"
  | "nav"
  | "folder"
  | "busy"
  | "opened"
  | "setOpened"
  | "query"
  | "mark"
  | "close"
  | "show"
  | "control"
  | "logout"
>) {
  return (
    <>
      {" "}
      <aside>
        <h1>
          <Layers />
          <span>CrypCloud</span>
          <button
            title="사이드바 전환"
            aria-expanded={!compact}
            onClick={() => useLayout.setState({ compact: !compact })}
          >
            <PanelLeft />
          </button>
        </h1>
        <nav>
          {sections.map((title, i) => {
            const Icon = icons[i]!;
            return (
              <button
                key={title}
                title={title}
                aria-label={title}
                className={i === filter ? "active" : ""}
                onClick={() => nav(i === 4 ? "" : folder, i)}
              >
                <Icon />
                <span>{title}</span>
              </button>
            );
          })}
          {admin && (
            <button
              disabled={busy}
              title="관리 콘솔"
              onClick={() => {
                location.hash = "admin";
              }}
            >
              <Layers />
              <span>관리 콘솔</span>
            </button>
          )}
        </nav>
        <section>
          <button
            disabled={busy}
            title={opened ? "키 잠금" : "키 관리"}
            onClick={() => {
              if (opened) {
                setOpened(false);
                mark(new Set());
                query("");
                close();
              } else show("키 관리");
            }}
          >
            {opened ? <Lock /> : <KeyRound />}
          </button>
          <button
            title="로그아웃"
            onClick={() => {
              control.current.abort();
              void logout().catch(() => location.reload());
            }}
          >
            <LogOut />
          </button>
        </section>
      </aside>
    </>
  );
}

function Status({ busy, control, message, notify, warning }: WorkspaceState) {
  const percent = usePercent();
  if (warning)
    return (
      <div role="alert" className="notice metadata-warning">
        <span id="metadata-warning">{warning}</span>
        <button onClick={() => location.reload()}>새로 고침</button>
      </div>
    );
  const status = busy ? (
    <div className="notice">
      <progress max="1" value={percent} />
      <button title="취소" onClick={() => control.current.abort()}>
        <X />
      </button>
    </div>
  ) : message ? (
    <div className="notice" role="alert">
      {message}
      <button title="알림 닫기" onClick={() => notify("")}>
        <X />
      </button>
    </div>
  ) : null;
  return status;
}
export default function Workspace({
  logout,
  admin,
}: {
  admin: boolean;
  logout: () => Promise<void>;
}) {
  const state = useWorkspace(logout);
  const { compact, busy, trash, start, error, panel } = state;
  const status = <Status {...state} />;
  return (
    <MotionConfig reducedMotion="user">
      <div
        aria-busy={busy}
        className={"workspace " + (compact ? "compact" : "")}
      >
        <Sidebar admin={admin} {...state} />{" "}
        <main
          className="library"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (!busy && !trash && e.dataTransfer.files.length)
              start([...e.dataTransfer.files]);
          }}
        >
          {error && !state.warning && (
            <p role="alert">목록을 불러올 수 없습니다.</p>
          )}
          <LibraryHeader {...state} />
          {!panel && status}
          <FileList {...state} />
          {state.data && !state.validating && state.hasNextPage && (
            <button ref={state.more} onClick={() => state.fetchNextPage()}>
              더 불러오기
            </button>
          )}
        </main>
        <WorkspaceDialog state={state} status={status} />
      </div>
    </MotionConfig>
  );
}
