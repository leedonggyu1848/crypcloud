import { favorite } from "../../../api/generated/client";
import type { Fields } from "../../featureProps";
import type { View } from "../../library";

export const favoriteFields = ["busy", "run"] as const;
export type FavoriteState = Fields<(typeof favoriteFields)[number]>;

export function favoriteLabel(file: View) {
  return file.favorite ? "즐겨찾기 해제" : "즐겨찾기 추가";
}

export function toggleFavorite(file: View, state: FavoriteState) {
  if (state.busy) return;
  void state.run(
    () =>
      favorite(file.id, {
        revision: file.revision,
        enabled: !file.favorite,
      }),
    false,
    [file],
  );
}
