import { Download } from "lucide-react";
import { menuContributor } from "../../menuContract";
import { visibleSelection } from "../../selection";
import { downloadFields, downloadFile, downloadFiles } from "./download";

export default menuContributor(
  [...downloadFields, "trash", "items", "selected"],
  (target, state) => {
    if (state.trash) return [];
    if (target.kind === "file") {
      return [
        {
          id: "feature:download:file",
          label: "다운로드",
          icon: Download,
          disabled: state.busy,
          order: 20,
          run: () => downloadFile(target.file, state),
        },
      ];
    }
    if (target.kind === "selection") {
      const { files, hidden } = visibleSelection({
        items: state.items,
        selected: state.selected,
      });
      return [
        {
          id: "feature:download:selection",
          label: "선택 항목 다운로드",
          icon: Download,
          disabled: state.busy || !files.length || hidden > 0,
          order: 10,
          run: () => downloadFiles(files, state),
        },
      ];
    }
    return [];
  },
);
