import { headerAction } from "../../featureProps";
import { moveSelectionInfo, openMoveDialog } from "./moveAction";
export const Selection = headerAction(
  ["trash", "items", "selected", "busy", "show"],
  function Selection({ state }) {
    if (state.trash) return null;
    const { hidden, disabled } = moveSelectionInfo(state);
    return (
      <>
        <button
          disabled={disabled}
          aria-describedby={hidden ? "move-hidden" : undefined}
          onClick={() => openMoveDialog(state)}
        >
          파일 이동
        </button>
        {hidden > 0 && (
          <small id="move-hidden" aria-live="polite">
            선택한 파일 {hidden}개가 숨겨져 있습니다. 검색과 필터를 지우세요.
          </small>
        )}
      </>
    );
  },
);
