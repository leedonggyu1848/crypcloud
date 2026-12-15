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
import { X } from "lucide-react";
import { Sidebar } from "./Sidebar";
import { usePercent } from "./useOperation";
import { useWorkspace, type WorkspaceState } from "./useWorkspace";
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
      <progress aria-label="작업 진행률" max="1" value={percent || undefined} />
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
              preferences={prefs}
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
              {error && !state.warning && <LoadError {...state} />}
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
function LoadError({
  busy,
  isFetching,
  refetch,
}: Pick<WorkspaceState, "busy" | "isFetching" | "refetch">) {
  return (
    <div className="notice" role="alert">
      목록을 불러올 수 없습니다.
      <button disabled={busy || isFetching} onClick={() => void refetch()}>
        다시 시도
      </button>
    </div>
  );
}
