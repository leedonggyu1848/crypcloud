import type { WorkspaceState } from "./useWorkspace";
import { lazy, Suspense, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X, Star } from "lucide-react";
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
    locked: !!item && needsKey(item),
    name: item?.display || dir?.name || "",
  };
}
function Editor({
  panel,
  dir,
  item,
  folder,
  run,
  nav,
  folders,
  busy,
  needsKey,
}: Pick<
  WorkspaceState,
  | "panel"
  | "dir"
  | "item"
  | "folder"
  | "run"
  | "nav"
  | "folders"
  | "busy"
  | "needsKey"
>) {
  const { parent, locked, name } = fieldsFor({ dir, item, folder, needsKey });
  const isEdit = panel === "폴더 관리" || panel === "파일 정보";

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
            void run(async () => {
              if (dir)
                return api.updateFolder(dir.id, {
                  name: title,
                  parentId: location,
                  revision: dir.revision,
                });
              if (item)
                return api.changeFile(item.id, {
                  name:
                    item.mode === "PLAIN"
                      ? title
                      : await keys().seal("name", title),
                  folderId: location,
                  revision: item.revision,
                });
              await api.createFolder({
                name: title,
                parentId: folder || undefined,
              });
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
          {isEdit && (
            <label>
              위치
              <select name="location" defaultValue={parent}>
                <option value="">내 저장소</option>
                {folders
                  .filter((f) => f.id !== dir?.id)
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <button className="primary" disabled={busy || locked}>
            {isEdit ? "변경 저장" : "만들기"}
          </button>
        </form>
      )}
      {dir && (
        <button
          disabled={busy}
          onClick={() =>
            window.confirm(
              "이 폴더와 하위 항목을 모두 휴지통으로 이동할까요?",
            ) && run(() => api.deleteFolder(dir.id, { revision: dir.revision }))
          }
        >
          폴더를 휴지통으로 이동
        </button>
      )}
    </>
  );
}

function text(values: FormData, name: string) {
  const field = values.get(name);
  return typeof field === "string" ? field : "";
}
function FileActions({
  panel,
  item,
  busy,
  run,
  needsKey,
  show,
  open,
  save,
  start,
}: Pick<
  WorkspaceState,
  | "panel"
  | "item"
  | "busy"
  | "run"
  | "needsKey"
  | "show"
  | "open"
  | "save"
  | "start"
>) {
  return (
    <>
      {" "}
      {panel === "파일 정보" && item?.playback && (
        <button
          disabled={busy}
          onClick={() => run(() => api.removePlayback(item.playback!))}
        >
          재생용 사본만 삭제
        </button>
      )}
      {panel === "파일 정보" && item && (
        <>
          <p>
            {size(item.size)} · {item.mode === "PLAIN" ? "비암호화" : "암호화"}
          </p>
          <div className="flex flex-wrap">
            <button
              disabled={busy}
              onClick={() => (needsKey(item) ? show("키 관리") : open(item))}
            >
              원본 열기
            </button>
            <button disabled={busy} onClick={() => save(item)}>
              다운로드
            </button>
            <button disabled={busy} onClick={() => start([], item)}>
              원본 교체
            </button>
            <button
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
              <Star />
              {item.favorite ? "즐겨찾기 해제" : "즐겨찾기 추가"}
            </button>
          </div>
          <button
            disabled={busy}
            onClick={() =>
              run(() => api.trash(item.id, { revision: item.revision }))
            }
          >
            휴지통으로 이동
          </button>
        </>
      )}
    </>
  );
}

export function WorkspaceDialog({
  state,
  status,
}: {
  state: WorkspaceState;
  status: ReactNode;
}) {
  const {
    panel,
    busy,
    close,
    notify,
    data,
    run,
    files,
    setOpened,
    show,
    preview,
    item,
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
        <Dialog.Content aria-describedby={undefined} className="box modal">
          <Dialog.Title>{panel}</Dialog.Title>
          <Dialog.Close disabled={busy} title="닫기">
            <X />
          </Dialog.Close>
          {panel === "키 관리" && data && (
            <KeyPanel
              busy={busy}
              data={data}
              run={run}
              resume={files.length > 0}
              onUnlock={() => {
                setOpened(true);
                if (files.length) show("업로드");
              }}
            />
          )}
          {panel === "업로드" && <UploadPanel {...state} />}
          <Editor {...state} />
          <FileActions {...state} />{" "}
          {panel === "원본 열기" &&
            preview &&
            (preview.mime === "stream" && item ? (
              <Suspense fallback="재생 준비 중…">
                <Player key={item.playback} file={item} />
              </Suspense>
            ) : preview.text != null ? (
              <pre>{preview.text}</pre>
            ) : preview.mime.startsWith("video/") ? (
              <Video key={preview.url} source={preview.url!} />
            ) : (
              <img alt={item?.display} src={preview.url} />
            ))}
          {status}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
