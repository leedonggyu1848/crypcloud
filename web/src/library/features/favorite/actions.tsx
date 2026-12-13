import { Star } from "lucide-react";
import { favorite } from "../../../api/generated/client";
import { fileAction } from "../../featureProps";

export const Summary = fileAction(
  ["busy", "run"],
  function Summary({ file: item, state: { busy, run } }) {
    return (
      <button
        title={item.favorite ? "즐겨찾기 해제" : "즐겨찾기 추가"}
        aria-pressed={item.favorite}
        disabled={busy}
        onClick={() =>
          run(() =>
            favorite(item.id, {
              revision: item.revision,
              enabled: !item.favorite,
            }),
          )
        }
      >
        <Star fill={item.favorite ? "currentColor" : "none"} />
      </button>
    );
  },
);
