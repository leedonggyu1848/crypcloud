import { Conversion, FolderOption } from "./FolderOptions";
import { folderTargets } from "./folderTargets";
import { folderChange, unknownName } from "./folderNames";
import { Versions } from "./Versions";
import { MovePanel } from "./MovePanel";
import { ProtectionIcon } from "./ProtectionIcon";
import type { WorkspaceState } from "./useWorkspace";
import { lazy, useState, Suspense, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  X,
  Star,
  Trash2,
  Play,
  Eye,
  Download,
  Replace,
  Ellipsis,
  Pencil,
  File,
  Folder,
} from "lucide-react";
import * as api from "../api/generated/client";
import KeyPanel from "../vault/KeyPanel";
import { keys } from "../vault/keys";
import { size } from "./library";
import { UploadPanel } from "./UploadPanel";
import Video from "../media/Video";
const Player = lazy(() => import("../media/Player"));
function fieldsFor({
  dir,
  item,
  folder,
  needsKey,
}: Pick<WorkspaceState, "dir" | "item" | "folder" | "needsKey">) {
  const parent = dir ? dir.parentId || "" : item ? item.folderId || "" : folder;
  return {
    parent,
    locked: item ? needsKey(item) : !!dir && unknownName(dir),
    name: item?.display || dir?.name || "",
  };
}
function Editor(state: WorkspaceState) {
  const { panel, dir, item, folder, run, nav, folders, busy, needsKey } = state;
  const { parent, locked, name } = fieldsFor({ dir, item, folder, needsKey });

  const isEdit = !!dir || panel === "파일 정보";

  return (
    <>
      {" "}
      {(panel === "새 폴더" || isEdit) && (
        <form
          className="edit"
          onSubmit={(e) => {
            e.preventDefault();
            const values = new FormData(e.currentTarget),
              title = text(values, "title").trim(),
              location = text(values, "location") || undefined;
            if (!title) return;
            void run(async (signal) => {
              if (item)
                return api.changeFile(item.id, {
                  metadataId: item.metadataId ?? undefined,
                  metadataRevision: item.metadataRevision ?? 0,
                  name:
                    title === item.display
                      ? item.name
                      : item.mode === "PLAIN"
                        ? title
                        : await keys().sealDisplay(
                            item.id,
                            (item.metadataRevision ?? 0) + 1,
                            title,
                          ),
                  folderId: location,
                  revision: item.revision,
                });
              const protect = !!dir?.sealedName || values.has("protect");
              const change = await folderChange(
                folders,
                dir ? location : folder || undefined,
                title,
                protect,
                dir,
              );
              if (dir) return api.updateFolder(dir.id, change, { signal });
              await api.createFolder(change, { signal });
              nav(folder);
            });
          }}
        >
          <label>
            이름
            <input
              name="title"
              required
              maxLength={255}
              disabled={locked}
              defaultValue={name}
            />
          </label>
          {!item && <FolderOption {...state} />}
          {isEdit && (
            <label>
              위치
              <select name="location" defaultValue={parent}>
                <option value="">내 저장소</option>
                {folderTargets(folders, dir).map((f) => (
                  <option key={f.id} value={f.id}>
                    {state.path(f.id)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button className="primary" disabled={busy || locked}>
            {isEdit ? "저장" : "만들기"}
          </button>
        </form>
      )}
      {panel === "새 폴더" && <Conversion {...state} />}
      {dir && panel === "폴더 관리" && (
        <button
          title="폴더를 휴지통으로 이동"
          className="danger"
          disabled={busy}
          onClick={() =>
            window.confirm(
              "이 폴더와 하위 항목을 모두 휴지통으로 이동할까요?",
            ) && run(() => api.deleteFolder(dir.id, { revision: dir.revision }))
          }
        >
          <Trash2 />
        </button>
      )}
    </>
  );
}

function text(values: FormData, name: string) {
  const field = values.get(name);
  return typeof field === "string" ? field : "";
}
function isVideo(item: NonNullable<WorkspaceState["item"]>) {
  return (
    !!item.playback ||
    item.mime.startsWith("video/") ||
    (item.mode === "ENCRYPTED" &&
      /\.(mp4|webm|mov|m4v|ogv)$/i.test(item.display))
  );
}
function FileActions(state: WorkspaceState) {
  const { item, busy, run, open, save, start, folders, needsKey } = state;
  const [editing, setEditing] = useState(false);
  if (!item) return null;
  const favorite = item.favorite ? "즐겨찾기 해제" : "즐겨찾기 추가";
  const video = isVideo(item);

  const playback = item.playback;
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
        <button
          title={favorite}
          aria-pressed={item.favorite}
          disabled={busy}
          onClick={() =>
            run(() =>
              api.favorite(item.id, {
                revision: item.revision,
                enabled: !item.favorite,
              }),
            )
          }
        >
          <Star fill={item.favorite ? "currentColor" : "none"} />
        </button>
      </div>
      <div className="file-tools">
        <button className="primary" disabled={busy} onClick={() => open(item)}>
          {video ? <Play /> : <Eye />}
          {video ? "재생" : "미리보기"}
        </button>
        <button title="다운로드" disabled={busy} onClick={() => save(item)}>
          <Download />
        </button>
        <button
          title="이름 및 위치 편집"
          disabled={busy || needsKey(item)}
          aria-expanded={editing}
          onClick={() => setEditing(!editing)}
        >
          <Pencil />
        </button>
      </div>
      {editing ? (
        <Editor {...state} />
      ) : (
        <div className="flex location">
          <Folder />
          {folders.find((f) => f.id === item.folderId)?.name || "내 저장소"}
        </div>
      )}
      <Versions file={item} state={state} />
      <details className="more">
        <summary>
          <Ellipsis />
          더보기
        </summary>
        <button disabled={busy} onClick={() => start([], item)}>
          <Replace />
          원본 교체
        </button>
        {playback && (
          <button
            disabled={busy}
            onClick={() =>
              window.confirm("원본을 유지하고 재생용 사본만 삭제할까요?") &&
              run(() => api.removePlayback(playback))
            }
          >
            <Trash2 />
            재생용 사본만 삭제
          </button>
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
  return panel === "원본 열기"
    ? preview?.mime === "stream" || preview?.mime.startsWith("video/")
      ? "재생"
      : "미리보기"
    : panel === "업로드" && item
      ? "원본 교체"
      : panel;
}
function Preview({ panel, item, preview }: WorkspaceState) {
  return (
    panel === "원본 열기" &&
    preview &&
    (preview.mime === "stream" && item ? (
      <Suspense fallback="재생 준비 중…">
        <Player key={item.version} file={item} copies={preview.copies!} />
      </Suspense>
    ) : preview.text != null ? (
      <>
        {preview.truncated && <p>원본이 더 길어 앞부분만 표시합니다.</p>}
        <pre>{preview.text}</pre>
      </>
    ) : preview.mime.startsWith("video/") ? (
      <Video key={preview.url} source={preview.url!} />
    ) : (
      <img alt={item?.display} src={preview.url} />
    ))
  );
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
          {panel === "키 관리" && data && (
            <KeyPanel
              busy={busy}
              data={data}
              run={run}
              read={state.read}
              resume={uploads.length > 0}
              onUnlock={() => {
                setOpened(true);
                if (uploads.length) show("업로드");
              }}
            />
          )}
          <PanelActions {...state} />
          <Preview {...state} />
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
      {panel === "폴더 관리" && !dir && (
        <p role="alert">폴더 목록이 변경되었습니다. 다시 열어 주세요.</p>
      )}
      {panel === "파일 이동" && <MovePanel {...state} />}
      {panel === "업로드" && <UploadPanel {...state} />}
      {panel === "파일 정보" ? (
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
