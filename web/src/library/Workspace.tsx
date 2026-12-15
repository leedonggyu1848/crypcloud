import { useWorkspaceHistory } from "./useWorkspaceHistory";
import { useWarnOnLeave } from "./useWarnOnLeave";
import { useFileDrag, isInternalFileDrag } from "./fileDrag";
import { VideoPreferences, usePreferences } from "../media/preferences";
import {
  sidebarProps,
  headerProps,
  dialogProps,
  listProps,
  select,
} from "./viewProps";
import { FeatureProvider, featureProps } from "./featureProps";
import { MotionConfig } from "motion/react";
import { Layers, PanelLeft, Lock, KeyRound, LogOut, X } from "lucide-react";
import { usePercent } from "./useOperation";
import { useWorkspace, type WorkspaceState } from "./useWorkspace";
import { sections, trashSection } from "./sections";
import { useLayout } from "./library";
import { LibraryHeader } from "./LibraryHeader";
import { FileList } from "./FileList";
import { WorkspaceDialog } from "./WorkspaceDialog";
import { CopyJobStatus } from "./CopyJobStatus";
import { useEffect, useEffectEvent } from "react";
import { watchLocation } from "../vault/keyLocation";

function useRemoteLock(state: WorkspaceState) {
  const vault = state.keyScope?.vaultId ?? state.data?.vaultId;
  const { account } = state;
  const change = useEffectEvent((forgotten: boolean) => {
    if (!forgotten || (!state.opened && state.panel !== "keys")) return;
    state.setOpened(false);
    state.mark(new Set());
    state.query("");
    // A plain preview can hold an unsaved draft or an in-flight save.
    if (state.panel === "preview" && state.item?.mode === "PLAIN") return;
    state.interrupt();
    state.notify("");
    state.dismiss();
  });
  useEffect(() => {
    if (!vault) return undefined;
    return watchLocation(account, vault, change);
  }, [account, vault]);
}

function Sidebar({
  admin,
  settings,
  ...state
}: { admin: boolean; settings: React.ReactNode } & ReturnType<
  typeof sidebarProps
>) {
  const { compact, filter, nav, folder, busy } = state;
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
          {sections.map((section) => {
            const { icon: Icon, title, id } = section;
            return (
              <button
                key={id}
                title={title}
                aria-label={title}
                className={id === filter.id ? "active" : ""}
                onClick={() =>
                  nav(id === trashSection.id ? "" : folder, section)
                }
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
                if (state.uploadQueue.hasJobs())
                  window.open("#admin", "_blank", "noopener");
                else location.hash = "admin";
              }}
            >
              <Layers />
              <span>관리 콘솔</span>
            </button>
          )}
        </nav>
        <SessionButtons {...state} settings={settings} />
      </aside>
    </>
  );
}

function Status({
  busy,
  control,
  message,
  notify,
  warning,
}: Pick<
  WorkspaceState,
  "busy" | "control" | "message" | "notify" | "warning"
>) {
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
  active,
  logout,
  admin,
}: {
  active: boolean;
  admin: boolean;
  logout: () => Promise<void>;
}) {
  const state = useWorkspace(logout);
  useRemoteLock(state);
  const drag = useFileDrag(state);
  const { refetch } = state;
  useEffect(() => {
    const refresh = () => {
      void refetch();
    };
    window.addEventListener("copy-job-finished", refresh);
    return () => window.removeEventListener("copy-job-finished", refresh);
  }, [refetch]);
  const prefs = usePreferences(state.account);
  useWorkspaceHistory(state, prefs, active);
  const { compact, busy, trash, openFiles, error, panel } = state;
  useWarnOnLeave(busy);
  const status = (
    <Status
      {...select(state, ["busy", "control", "message", "notify", "warning"])}
    />
  );
  return (
    <MotionConfig reducedMotion="user">
      <VideoPreferences.Provider value={prefs.value}>
        <FeatureProvider value={featureProps(state)}>
          <div
            aria-busy={busy}
            className={"workspace " + (compact ? "compact" : "")}
          >
            <Sidebar
              settings={prefs.settings}
              admin={admin}
              {...sidebarProps(state)}
            />{" "}
            <main
              className="library"
              {...drag.handlers}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (
                  !isInternalFileDrag(e.dataTransfer) &&
                  !busy &&
                  !trash &&
                  e.dataTransfer.files.length
                )
                  openFiles([...e.dataTransfer.files]);
              }}
            >
              {error && !state.warning && (
                <p role="alert">목록을 불러올 수 없습니다.</p>
              )}
              {drag.preview}
              <LibraryHeader {...headerProps(state)} />
              {!panel && status}
              {state.uploadQueue.status}
              <CopyJobStatus opened={state.opened} />
              <FileList {...listProps(state)} />
              {state.data && !state.validating && state.hasNextPage && (
                <button ref={state.more} onClick={() => state.fetchNextPage()}>
                  더 불러오기
                </button>
              )}
            </main>
            <WorkspaceDialog state={dialogProps(state)} status={status} />
          </div>
        </FeatureProvider>
      </VideoPreferences.Provider>
    </MotionConfig>
  );
}
function SessionButtons({
  settings,
  busy,
  opened,
  setOpened,
  mark,
  query,
  notify,
  close,
  show,
  control,
  logout,
}: Pick<
  WorkspaceState,
  | "busy"
  | "opened"
  | "setOpened"
  | "mark"
  | "query"
  | "notify"
  | "close"
  | "show"
  | "control"
  | "logout"
> & { settings: React.ReactNode }) {
  return (
    <section>
      {settings}
      <button
        disabled={busy}
        title={opened ? "키 잠금" : "키 관리"}
        onClick={() => {
          if (opened) {
            setOpened(false);
            mark(new Set());
            query("");
            notify("");
            close();
          } else show("keys");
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
  );
}
