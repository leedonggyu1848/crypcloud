import type { Fields } from "../../featureProps";
import type { View } from "../../library";
import { fileKey, visibleSelection } from "../../selection";
import { panelId } from "./panel";

export const moveActionFields = [
  "trash",
  "items",
  "selected",
  "busy",
  "show",
  "mark",
] as const;

export type MoveActionState = Fields<(typeof moveActionFields)[number]>;

export function moveSelectionInfo(
  state: Pick<MoveActionState, "items" | "selected" | "busy">,
) {
  const { count, hidden } = visibleSelection({
    items: state.items,
    selected: state.selected,
  });
  return {
    count,
    hidden,
    disabled: state.busy || !count || hidden > 0,
  };
}

export function openMoveDialog(
  state: Pick<MoveActionState, "busy" | "trash" | "show">,
) {
  if (state.busy || state.trash) return;
  state.show(panelId);
}

export function openMoveFileDialog(
  file: View,
  state: Pick<MoveActionState, "busy" | "trash" | "mark" | "show">,
) {
  if (state.busy || state.trash) return;
  state.mark(new Set([fileKey(file)]));
  state.show(panelId);
}
