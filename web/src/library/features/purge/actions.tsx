import { headerAction, type Fields } from "../../featureProps";
const purgeFields = [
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
type PurgeState = Fields<(typeof purgeFields)[number]>;
import { purge, type Revision } from "../../../api/generated/client";

function ref({ id, revision }: Revision) {
  return { id, revision };
}

function targets(state: PurgeState, all: boolean) {
  const files = all
    ? (state.data?.files.filter((f) => f.trashed) ?? [])
    : state.items.filter((f) => state.selected.has(f.id));
  const folders = all
    ? (state.data?.folders.filter((f) => f.trashed) ?? [])
    : state.dirs.filter((f) => state.selected.has("folder:" + f.id));
  return { files, folders };
}

function purgeButton({
  state,
  all = false,
}: {
  state: PurgeState;
  all?: boolean;
}) {
  const { run, busy, syncing, mark, toggle } = state;
  const { files, folders } = targets(state, all);
  const scope = all
    ? "검색으로 숨겨진 항목을 포함한 휴지통 전체"
    : "선택한 항목";
  return (
    <button
      className="danger"
      title={all ? "휴지통 비우기" : "영구 삭제"}
      disabled={
        busy ||
        (!files.length && !folders.length) ||
        (all && (syncing || !!state.error))
      }
      onClick={() => {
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
        void run(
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
              mark(new Set());
              toggle(false);
            }
          },
          false,
          files,
        );
      }}
    >
      {all ? "휴지통 비우기" : "영구 삭제"}
    </button>
  );
}

export const Toolbar = headerAction(purgeFields, function Toolbar({ state }) {
  return state.trash ? purgeButton({ state, all: true }) : null;
});
export const Selection = headerAction(
  purgeFields,
  function Selection({ state }) {
    return state.trash ? purgeButton({ state }) : null;
  },
);
