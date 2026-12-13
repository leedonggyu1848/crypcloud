import type { WorkspaceState } from "../../useWorkspace";
import { panelId } from "./panel";
export function Selection({ state }: { state: WorkspaceState }) {
  if (state.trash) return null;
  const count = state.items.filter((file) =>
    state.selected.has(file.id),
  ).length;
  return (
    <MoveButton
      hidden={state.selected.size - count}
      disabled={state.busy || !count}
      show={state.show}
    />
  );
}
function MoveButton({
  hidden,
  disabled,
  show,
}: {
  hidden: number;
  disabled: boolean;
  show: WorkspaceState["show"];
}) {
  return (
    <>
      <button
        disabled={disabled || hidden > 0}
        aria-describedby={hidden ? "move-hidden" : undefined}
        onClick={() => show(panelId)}
      >
        파일 이동
      </button>
      {hidden > 0 && (
        <small id="move-hidden" aria-live="polite">
          선택한 파일 {hidden}개가 보이지 않습니다. 검색어와 필터를 지우거나
          파일을 다시 선택한 후 이동하세요.
        </small>
      )}
    </>
  );
}
