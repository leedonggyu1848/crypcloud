import { History } from "lucide-react";
import { menuContributor } from "../../menuContract";

export default menuContributor(
  ["busy", "trash", "pick", "show"],
  (target, state) => {
    if (state.trash || target.kind !== "file") return [];
    return [
      {
        id: "feature:versions:open",
        label: "버전 기록",
        icon: History,
        disabled: state.busy,
        order: 60,
        run: () => {
          if (state.busy) return;
          state.pick(target.file);
          state.show("file", "versions");
        },
      },
    ];
  },
);
