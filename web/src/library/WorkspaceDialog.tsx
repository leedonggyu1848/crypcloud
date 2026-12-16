import type { dialogProps } from "./viewProps";
import { isVideoItem, mayHaveCopies } from "./usePreview";
import { CopyActions } from "./CopyActions";
import { Editor } from "./Editor";
import { ActionSlot } from "./ActionSlot";
import { registeredPanel, panelTitle } from "./panels";
import { ProtectionIcon } from "./ProtectionIcon";
import type { WorkspaceState } from "./useWorkspace";
import { useRef, useState, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  X,
  ArrowLeft,
  Trash2,
  Play,
  Eye,
  ChevronDown,
  Pencil,
  Folder,
} from "lucide-react";
import KeyPanel from "../vault/KeyPanel";

import { fileSize, keyAction } from "./library";
import { category } from "./sections";
import { trashFile } from "./libraryActions";

import { Preview } from "./Preview";
type DialogState = ReturnType<typeof dialogProps>;
function DashAction({
  item,
  busy,
  open,
}: Pick<WorkspaceState, "item" | "busy" | "open">) {
  if (!item || !mayHaveCopies(item)) return null;
  return (
    <button disabled={busy} onClick={() => open(item, true)}>
      <Play /> MPEG-DASH
    </button>
  );
}
function FileActions(state: DialogState) {
  const { item, busy, run, open, path, needsKey } = state;
  const [editing, setEditing] = useState(() => state.dialogSection === "edit");
  if (!item) return null;

  const video = isVideoItem(item);
  const { icon: Icon, id } = category(item);

  return (
    <>
      <div className="file-summary" data-kind={id}>
        <Icon />
        <div>
          <strong>{item.display}</strong>
          <div className="flex">
            <small>{fileSize(item)}</small>
            <ProtectionIcon mode={item.mode} />
          </div>
        </div>
        <ActionSlot name="Summary" file={item} />
      </div>
      <div className="file-tools">
        <button className="primary" disabled={busy} onClick={() => open(item)}>
          {video ? <Play /> : <Eye />}
          {video ? "재생" : "미리보기"}
        </button>
        <ActionSlot name="Tools" file={item} />
        <button
          title="이름 및 위치 편집"
          disabled={busy || needsKey(item)}
          aria-expanded={editing}
          onClick={() => setEditing(!editing)}
        >
          <Pencil />
        </button>
      </div>
      <ActionSlot name="Help" file={item} />
      {editing ? (
        <Editor {...state} />
      ) : (
        <div className="flex location">
          <Folder />
          {path(item.folderId)}
        </div>
      )}
      <ActionSlot name="Details" file={item} />
      <details className="more">
        <summary>
          더보기 <ChevronDown />
        </summary>
        <DashAction {...state} />
        <ActionSlot name="More" file={item} />
        {video && (
          <CopyActions
            locked={needsKey(item)}
            key={item.version}
            item={item}
            busy={busy}
            run={run}
            read={state.read}
          />
        )}
        <button
          className="danger"
          disabled={busy}
          onClick={() => trashFile(item, state)}
        >
          <Trash2 />
          휴지통으로 이동
        </button>
      </details>
    </>
  );
}

function dialogTitle({
  panel,
  item,
  preview,
  data,
}: Pick<WorkspaceState, "panel" | "item" | "preview" | "data">) {
  if (panel === "keys") return keyAction(data);
  if (panel !== "preview") return panel && panelTitle(panel, !!item);
  if (preview?.edit) return "문서 편집";
  return preview?.mime === "stream" || preview?.mime.startsWith("video/")
    ? "재생"
    : "미리보기";
}
function useDialogFocus() {
  const opener = useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus(event: Event) {
      const active = document.activeElement;
      opener.current =
        active instanceof HTMLElement && active !== document.body
          ? active
          : null;
      if (!(event.currentTarget instanceof HTMLElement)) return;
      const input = event.currentTarget.querySelector<HTMLElement>(
        '[data-initial-focus="true"]:enabled',
      );
      if (input) {
        event.preventDefault();
        input.focus();
      }
    },
    onCloseAutoFocus(event: Event) {
      event.preventDefault();
      const target = opener.current;
      opener.current = null;
      if (target?.isConnected && !target.matches(":disabled")) {
        target.focus({ preventScroll: true });
      } else {
        document
          .querySelector<HTMLElement>(".file-list")
          ?.focus({ preventScroll: true });
      }
    },
  };
}

function Keys(state: DialogState) {
  const {
    account,
    data,
    busy,
    notify,
    run,
    read,
    resumePanel,
    setOpened,
    resumeDialog,
  } = state;
  if (!data)
    return (
      <output>
        {state.error
          ? "목록을 다시 불러온 후 키를 관리할 수 있습니다."
          : "키 정보를 불러오는 중…"}
      </output>
    );
  return (
    <KeyPanel
      key={JSON.stringify([account, data.vaultId])}
      account={account}
      notify={notify}
      busy={busy}
      data={data}
      run={run}
      read={read}
      resume={!!resumePanel}
      onUnlock={() => {
        setOpened(true);
        resumeDialog();
      }}
    />
  );
}

function returnToDraft(state: DialogState) {
  state.notify("");
  state.resumeDialog();
}

function DialogHeading(state: DialogState) {
  return (
    <div className="modal-heading">
      {state.resumePanel && (
        <button
          disabled={state.busy}
          title={panelTitle(state.resumePanel, !!state.item) + "로 돌아가기"}
          onClick={() => returnToDraft(state)}
        >
          <ArrowLeft />
        </button>
      )}
      <Dialog.Title>
        {dialogTitle(state)}
        {state.panel === "preview" && !state.preview?.source && state.item && (
          <span title={state.item.display}>{state.item.display}</span>
        )}
      </Dialog.Title>
      <Dialog.Close disabled={state.busy} title="닫기">
        <X />
      </Dialog.Close>
    </div>
  );
}

export function WorkspaceDialog({
  state,
  status,
}: {
  state: DialogState;
  status: ReactNode;
}) {
  const { panel, busy, close, notify } = state;
  const focus = useDialogFocus();
  return (
    <Dialog.Root
      open={!!panel}
      onOpenChange={(v) => {
        if (!v && !busy) {
          close();
          notify("");
        }
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="veil" />
        <Dialog.Content
          aria-describedby={state.warning ? "metadata-warning" : undefined}
          className="box modal"
          onEscapeKeyDown={(event) => {
            if (state.resumePanel && !busy) {
              event.preventDefault();
              returnToDraft(state);
            }
          }}
          {...focus}
        >
          <DialogHeading {...state} />
          {state.warning && status}
          {panel === "keys" && <Keys {...state} />}
          <PanelActions {...state} />
          {panel === "preview" && !state.warning && itemCanOpen(state) && (
            <Preview key={state.item?.version} {...state} />
          )}
          {!state.warning && status}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function fileActionKey(state: DialogState) {
  return `${state.item?.id ?? ""}:${state.dialogSection ?? ""}`;
}

function folderActionKey(dir: DialogState["dir"]) {
  return dir
    ? JSON.stringify([dir.id, dir.revision, dir.sealedName, dir.nameState])
    : "newFolder";
}

function PanelActions(state: DialogState) {
  const { panel, dir } = state;
  // Preserve a feature's draft while the key dialog is in front of it.
  const extension = registeredPanel(state.resumePanel ?? panel);
  if (extension) return <extension.Content key={extension.id} />;
  if (panel === "file")
    return <FileActions key={fileActionKey(state)} {...state} />;
  if (panel === "folder" && !dir)
    return <p role="alert">폴더 목록이 변경되었습니다. 다시 열어 주세요.</p>;
  if (panel !== "folder" && panel !== "newFolder") return null;
  return <Editor key={folderActionKey(dir)} {...state} />;
}

function itemCanOpen(state: DialogState) {
  return state.item && !state.needsKey(state.item);
}
