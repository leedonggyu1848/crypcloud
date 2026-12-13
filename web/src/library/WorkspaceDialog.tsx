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
  Replace,
  Ellipsis,
  Pencil,
  File,
  Folder,
} from "lucide-react";
import * as api from "../api/generated/client";
import KeyPanel from "../vault/KeyPanel";

import { size } from "./library";
import { UploadPanel } from "./features/upload";
import { Preview } from "./Preview";
function DashAction({ item, busy, open }: WorkspaceState) {
  if (!item || !mayHaveCopies(item)) return null;
  return (
    <button disabled={busy} onClick={() => open(item, true)}>
      <Play /> MPEG-DASH
    </button>
  );
}
function FileActions(state: WorkspaceState) {
  const { item, busy, run, open, start, folders, needsKey } = state;
  const [editing, setEditing] = useState(false);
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
            <small>{size(item.size)}</small>
            <ProtectionIcon mode={item.mode} />
          </div>
        </div>
        <ActionSlot name="Summary" state={state} file={item} />
      </div>
      <div className="file-tools">
        <button className="primary" disabled={busy} onClick={() => open(item)}>
          {video ? <Play /> : <Eye />}
          {video ? "재생" : "미리보기"}
        </button>
        <ActionSlot name="Tools" state={state} file={item} />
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
      <ActionSlot name="Help" file={item} state={state} />
      {editing ? (
        <Editor {...state} />
      ) : (
        <div className="flex location">
          <Folder />
          {folders.find((f) => f.id === item.folderId)?.name || "내 저장소"}
        </div>
      )}
      <ActionSlot name="Details" file={item} state={state} />
      <details
        className="more"
        onToggle={(event) => setMore(event.currentTarget.open)}
      >
        <summary>
          <Ellipsis />
          더보기
        </summary>
        <button disabled={busy} onClick={() => start([], item)}>
          <Replace />
          원본 교체
        </button>
        {more && mayHaveCopies(item) && (
          <CopyActions key={item.version} item={item} busy={busy} run={run} />
        )}
        <button
          className="danger"
          disabled={busy}
          onClick={() =>
            window.confirm("파일을 휴지통으로 이동할까요?") &&
            run(() => api.trash(item.id, { revision: item.revision }))
          }
        >
          <Trash2 />
          휴지통으로 이동
        </button>
      </details>
    </>
  );
}

function dialogTitle({ panel, item, preview }: WorkspaceState) {
  return panel === "preview"
    ? preview?.mime === "stream" || preview?.mime.startsWith("video/")
      ? "재생"
      : "미리보기"
    : panel === "upload" && item
      ? "원본 교체"
      : panel && panelTitle(panel);
}
export function WorkspaceDialog({
  state,
  status,
}: {
  state: WorkspaceState;
  status: ReactNode;
}) {
  const { panel, busy, close, notify, data, run, uploads, setOpened, show } =
    state;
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
              busy={busy}
              data={data}
              run={run}
              read={state.read}
              resume={uploads.length > 0}
              onUnlock={() => {
                setOpened(true);
                if (uploads.length) show("upload");
              }}
            />
          )}
          <PanelActions {...state} />
          {panel === "preview" && (
            <Preview key={state.item?.version} {...state} />
          )}
          {!state.warning && status}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function PanelActions(state: WorkspaceState) {
  const { panel, dir } = state;

  return (
    <>
      {panel === "folder" && !dir && (
        <p role="alert">폴더 목록이 변경되었습니다. 다시 열어 주세요.</p>
      )}
      {panelEntries.map(
        ({ id, Content }) => panel === id && <Content key={id} {...state} />,
      )}
      {panel === "upload" && <UploadPanel {...state} />}
      {panel === "file" ? (
        <FileActions {...state} />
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
