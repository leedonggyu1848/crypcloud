import { FolderInput } from "lucide-react";
import { menuContributor } from "../../menuContract";
import {
  moveActionFields,
  moveSelectionInfo,
  openMoveDialog,
  openMoveFileDialog,
} from "./moveAction";

export default menuContributor(moveActionFields, (target, state) => {
  if (state.trash) return [];
  if (target.kind === "file") {
    return [
      {
        id: "feature:move:file",
        label: "이동",
        icon: FolderInput,
        disabled: state.busy,
        order: 40,
        run: () => openMoveFileDialog(target.file, state),
      },
    ];
  }
  if (target.kind === "selection") {
    const { disabled } = moveSelectionInfo(state);
    return [
      {
        id: "feature:move:selection",
        label: "이동",
        icon: FolderInput,
        disabled,
        order: 20,
        run: () => openMoveDialog(state),
      },
    ];
  }
  return [];
});
