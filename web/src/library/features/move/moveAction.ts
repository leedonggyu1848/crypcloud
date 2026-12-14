import type { Fields } from "../../featureProps";
import type { View } from "../../library";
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
  const count = state.items.filter((file) =>
    state.selected.has(file.id),
  ).length;
  const hidden = state.selected.size - count;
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
  state.mark(new Set([file.id]));
  state.show(panelId);
}
