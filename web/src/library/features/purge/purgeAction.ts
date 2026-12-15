import { purge, type Revision } from "../../../api/generated/client";
import type { Folder, Item } from "../../../api/schemas";
import type { Fields } from "../../featureProps";
import { visibleSelection } from "../../selection";

export const purgeFields = [
  "trash",
  "data",
  "items",
  "selected",
  "dirs",
  "busy",
  "syncing",
  "run",
  "mark",
  "toggle",
  "error",
] as const;

export type PurgeState = Fields<(typeof purgeFields)[number]>;

function ref({ id, revision }: Revision) {
  return { id, revision };
}

export function purgeTargets(
  state: Pick<PurgeState, "data" | "items" | "dirs" | "selected" | "trash">,
  all: boolean,
) {
  if (all) {
    return {
      files: state.data?.files.filter((f) => f.trashed) ?? [],
      folders: state.data?.folders.filter((f) => f.trashed) ?? [],
    };
  }
  const { files, folders } = visibleSelection(state);
  return { files, folders };
}

export function canPurgeEntries(
  files: readonly Revision[],
  folders: readonly Revision[],
  state: Pick<PurgeState, "busy" | "syncing" | "error">,
  all = false,
) {
  return (
    !state.busy &&
    (files.length > 0 || folders.length > 0) &&
    (!all || (!state.syncing && !state.error))
  );
}

export function purgeEntries(
  files: Item[],
  folders: Folder[],
  all: boolean,
  state: Pick<
    PurgeState,
    "run" | "busy" | "syncing" | "error" | "mark" | "toggle"
  >,
) {
  if (!canPurgeEntries(files, folders, state, all)) return;
  const scope = all
    ? "검색으로 숨겨진 항목을 포함한 휴지통 전체"
    : "선택한 항목";
  if (
    !window.confirm(
      scope +
        " (파일 " +
        files.length +
        "개, 폴더 " +
        folders.length +
        "개 및 하위 항목과 이전 버전)를 영구 삭제할까요? 복구할 수 없습니다.",
    )
  )
    return;
  void state.run(
    async (signal) => {
      try {
        await purge(
          {
            files: files.map(ref),
            folders: folders.map(ref),
          },
          { signal },
        );
      } catch {
        throw Error(
          "삭제 결과를 확인하세요. 변경된 항목은 다시 선택하고, 남은 객체 정리는 자동 재시도됩니다.",
        );
      } finally {
        state.mark(new Set());
        state.toggle(false);
      }
    },
    false,
    files,
  );
}
