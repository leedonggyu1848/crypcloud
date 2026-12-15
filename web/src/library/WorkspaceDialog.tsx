import type { dialogProps } from "./viewProps";
import { isVideoItem, mayHaveCopies } from "./usePreview";
import { CopyActions } from "./CopyActions";
import { Editor } from "./Editor";
import { ActionSlot } from "./ActionSlot";
import { panelEntries, panelTitle } from "./panels";
import { ProtectionIcon } from "./ProtectionIcon";
import type { WorkspaceState } from "./useWorkspace";
import { useState, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  X,
  Trash2,
  Play,
  Eye,
  Ellipsis,
  Pencil,
  File,
  Folder,
} from "lucide-react";
import KeyPanel from "../vault/KeyPanel";

import { fileSize } from "./library";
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
  const { item, busy, run, open, folders, needsKey } = state;
  const [editing, setEditing] = useState(() => state.dialogSection === "edit");
  const [more, setMore] = useState(false);
  if (!item) return null;

  const video = isVideoItem(item);

  return (
    <>
      <div className="file-summary">
        <File />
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
      <DashAction {...state} />
      <ActionSlot name="Help" file={item} />
      {editing ? (
        <Editor {...state} />
      ) : (
        <div className="flex location">
          <Folder />
          {folders.find((f) => f.id === item.folderId)?.name || "내 저장소"}
        </div>
      )}
      <ActionSlot name="Details" file={item} />
      <details
        className="more"
        onToggle={(event) => setMore(event.currentTarget.open)}
      >
        <summary>
          <Ellipsis />
          더보기
        </summary>
        <ActionSlot name="More" file={item} />
        {more && video && (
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
}: Pick<WorkspaceState, "panel" | "item" | "preview">) {
  return panel === "preview"
    ? preview?.mime === "stream" || preview?.mime.startsWith("video/")
      ? "재생"
      : "미리보기"
    : panel && panelTitle(panel, !!item);
}
export function WorkspaceDialog({
  state,
  status,
}: {
  state: DialogState;
  status: ReactNode;
}) {
  const {
    panel,
    busy,
    close,
    notify,
    data,
    run,
    resumePanel,
    setOpened,
    resumeAfterUnlock,
  } = state;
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
        >
          <Dialog.Title>{dialogTitle(state)}</Dialog.Title>
          <Dialog.Close disabled={busy} title="닫기">
            <X />
          </Dialog.Close>
          {state.warning && status}
          {panel === "keys" && data && (
            <KeyPanel
              key={JSON.stringify([state.account, data.vaultId])}
              account={state.account}
              notify={notify}
              busy={busy}
              data={data}
              run={run}
              read={state.read}
              resume={!!resumePanel}
              onUnlock={() => {
                setOpened(true);
                resumeAfterUnlock();
              }}
            />
          )}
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

function PanelActions(state: DialogState) {
  const { panel, dir } = state;

  return (
    <>
      {panel === "folder" && !dir && (
        <p role="alert">폴더 목록이 변경되었습니다. 다시 열어 주세요.</p>
      )}
      {panelEntries.map(
        ({ id, Content }) =>
          (state.resumePanel ?? panel) === id && <Content key={id} />,
      )}
      {panel === "file" ? (
        <FileActions key={fileActionKey(state)} {...state} />
      ) : (
        <Editor
          key={JSON.stringify([
            dir?.id,
            dir?.revision,
            dir?.sealedName,
            dir?.nameState,
          ])}
          {...state}
        />
      )}{" "}
    </>
  );
}

function itemCanOpen(state: DialogState) {
  return state.item && !state.needsKey(state.item);
}
