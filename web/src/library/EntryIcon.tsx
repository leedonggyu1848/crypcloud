import { Folder as FolderIcon, Lock } from "lucide-react";
import * as api from "../api/generated/client";
import type { Folder } from "../api/schemas";
import type { View } from "./library";
import { category } from "./sections";

export function EntryIcon({
  entry,
  grid,
  trash,
}: {
  entry: Folder | View;
  grid: boolean;
  trash: boolean;
}) {
  const file = "mode" in entry ? entry : undefined;
  const Icon = file ? category(file).icon : FolderIcon;
  if (!grid) return <Icon />;
  return (
    <span className="tile">
      {file?.mode === "ENCRYPTED" ? (
        <Lock />
      ) : file?.thumbnail && !trash ? (
        <img
          draggable={false}
          alt=""
          src={api.getImageUrl(file.version)}
          loading="lazy"
        />
      ) : (
        <Icon />
      )}
    </span>
  );
}
