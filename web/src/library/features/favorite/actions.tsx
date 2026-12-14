import { Star } from "lucide-react";
import { fileAction } from "../../featureProps";
import {
  favoriteFields,
  favoriteLabel,
  toggleFavorite,
} from "./favoriteAction";

export const Summary = fileAction(
  favoriteFields,
  function Summary({ file: item, state }) {
    return (
      <button
        title={favoriteLabel(item)}
        aria-pressed={item.favorite}
        disabled={state.busy}
        onClick={() => toggleFavorite(item, state)}
      >
        <Star fill={item.favorite ? "currentColor" : "none"} />
      </button>
    );
  },
);
