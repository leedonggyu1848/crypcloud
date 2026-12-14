import { FileUp, FolderUp } from "lucide-react";
import { menuContributor } from "../../menuContract";
import { pickFiles } from "./picker";

export default menuContributor(
  ["busy", "trash", "data", "openFiles"],
  (target, state) => {
    if (target.kind !== "empty") return [];
    const disabled = state.busy || state.trash || !state.data;
    return [
      {
        id: "feature:upload:files",
        label: "파일 업로드",
        icon: FileUp,
        disabled,
        order: 20,
        run: () => pickFiles(false, (files) => state.openFiles(files)),
      },
      {
        id: "feature:upload:folder",
        label: "폴더 업로드",
        icon: FolderUp,
        disabled,
        order: 30,
        run: () => pickFiles(true, (files) => state.openFiles(files)),
      },
    ];
  },
);
