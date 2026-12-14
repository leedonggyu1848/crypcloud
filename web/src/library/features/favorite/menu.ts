import { Star } from "lucide-react";
import { menuContributor } from "../../menuContract";
import {
  favoriteFields,
  favoriteLabel,
  toggleFavorite,
} from "./favoriteAction";

export default menuContributor(
  [...favoriteFields, "trash"],
  (target, state) => {
    if (state.trash || target.kind !== "file") return [];
    return [
      {
        id: "feature:favorite:toggle",
        label: favoriteLabel(target.file),
        icon: Star,
        disabled: state.busy,
        order: 50,
        run: () => toggleFavorite(target.file, state),
      },
    ];
  },
);
