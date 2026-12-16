import { confirmAction } from "../../../shared/decisionStore";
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

export async function purgeEntries(
  files: Item[],
  folders: Folder[],
  all: boolean,
  state: Pick<
    PurgeState,
    "run" | "busy" | "syncing" | "error" | "mark" | "toggle"
  >,
) {
  if (!canPurgeEntries(files, folders, state, all)) return;
  const count = files.length + folders.length;
  if (
    !(await confirmAction(
      (all ? "휴지통 전체 " : "") +
        count +
        "개 항목을 영구 삭제할까요? 복구할 수 없습니다.",
    ))
  )
    return;
  await state.run(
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
        throw Error("일부 항목을 삭제하지 못했습니다. 다시 시도하세요.");
      } finally {
        state.mark(new Set());
        state.toggle(false);
      }
    },
    false,
    files,
  );
}
