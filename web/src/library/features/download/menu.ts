import { Download } from "lucide-react";
import { menuContributor } from "../../menuContract";
import { downloadFields, downloadFile, downloadFiles } from "./download";

export default menuContributor(
  [...downloadFields, "trash", "selected"],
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
      const hidden = state.selected.size !== target.files.length;
      return [
        {
          id: "feature:download:selection",
          label: "선택 항목 다운로드",
          icon: Download,
          disabled: state.busy || !target.files.length || hidden,
          order: 10,
          run: () => downloadFiles(target.files, state),
        },
      ];
    }
    return [];
  },
);
