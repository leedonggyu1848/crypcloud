import { Conversion, FolderOption } from "./FolderOptions";
import { folderTargets } from "./folderTargets";
import { folderChange, unknownName } from "./folderNames";
import type { WorkspaceState } from "./useWorkspace";
import { Trash2 } from "lucide-react";
import { keys } from "../vault/keys";
import * as api from "../api/generated/client";
function titleLimit(item: WorkspaceState["item"]) {
  return item?.mode === "ENCRYPTED" ? undefined : 255;
}
function fieldsFor({
  dir,
  item,
  folder,
  needsKey,
}: Pick<WorkspaceState, "dir" | "item" | "folder" | "needsKey">) {
  const parent = dir ? dir.parentId : item ? item.folderId : folder;
  return {
    maxLength: titleLimit(item),
    parent: parent ?? "",
    locked: item ? needsKey(item) : !!dir && unknownName(dir),
    name: item?.display || dir?.name || "",
  };
}
async function rename(
  item: NonNullable<WorkspaceState["item"]>,
  title: string,
  location?: string,
) {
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
}
function saveChanges(
  {
    run,
    item,
    dir,
    folder,
    folders,
    nav,
  }: Pick<
    WorkspaceState,
    "run" | "item" | "dir" | "folder" | "folders" | "nav"
  >,
  values: FormData,
) {
  const title = text(values, "title").trim();
  const location = text(values, "location") || undefined;
  if (!title) return;
  void run(async (signal) => {
    if (item) return rename(item, title, location);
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
}
function DeleteFolder({
  dir,
  run,
  busy,
}: Pick<WorkspaceState, "dir" | "run" | "busy">) {
  if (!dir) return null;
  return (
    <button
      title="폴더를 휴지통으로 이동"
      className="danger"
      disabled={busy}
      onClick={() =>
        window.confirm("이 폴더와 하위 항목을 모두 휴지통으로 이동할까요?") &&
        run(() => api.deleteFolder(dir.id, { revision: dir.revision }))
      }
    >
      <Trash2 />
    </button>
  );
}

export function Editor(
  state: Pick<
    WorkspaceState,
    | "run"
    | "item"
    | "dir"
    | "folder"
    | "folders"
    | "nav"
    | "path"
    | "opened"
    | "busy"
    | "progress"
    | "notify"
    | "panel"
    | "needsKey"
  >,
) {
  const { panel, dir, item, folder, folders, busy, needsKey } = state;
  const { parent, locked, name, maxLength } = fieldsFor({
    dir,
    item,
    folder,
    needsKey,
  });

  const isEdit = !!dir || panel === "file";

  return (
    <>
      {" "}
      {(panel === "newFolder" || isEdit) && (
        <form
          className="edit"
          onSubmit={(e) => {
            e.preventDefault();
            saveChanges(state, new FormData(e.currentTarget));
          }}
        >
          <label>
            이름
            <input
              name="title"
              required
              maxLength={maxLength}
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
      {panel === "newFolder" && <Conversion {...state} />}
      {panel === "folder" && <DeleteFolder {...state} />}
    </>
  );
}

function text(values: FormData, name: string) {
  const field = values.get(name);
  return typeof field === "string" ? field : "";
}
