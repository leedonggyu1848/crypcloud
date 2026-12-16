import { Trash2 } from "lucide-react";
import { menuContributor } from "../../menuContract";
import { canPurgeEntries, purgeEntries, purgeFields } from "./purgeAction";

export default menuContributor(purgeFields, (target, state) => {
  if (!state.trash || target.kind === "empty") return [];
  const files =
    target.kind === "file"
      ? [target.file]
      : target.kind === "selection"
        ? target.files
        : [];
  const folders =
    target.kind === "folder"
      ? [target.folder]
      : target.kind === "selection"
        ? target.folders
        : [];
  return [
    {
      id: "feature:purge:delete",
      label: "영구 삭제",
      icon: Trash2,
      disabled: !canPurgeEntries(files, folders, state, false),
      danger: true,
      order: 20,
      run: () => void purgeEntries(files, folders, false, state),
    },
  ];
});
