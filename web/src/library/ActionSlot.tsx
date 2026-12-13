import type { ComponentType } from "react";
import type { WorkspaceState } from "./useWorkspace";
import type { View } from "./library";

export type FileAction = { state: WorkspaceState; file: View };
type FileSlot = "Row" | "Help" | "Original" | "Summary" | "Tools" | "Details";
type HeaderSlot = "Toolbar" | "Selection";
type Actions = Partial<
  Record<FileSlot, ComponentType<FileAction>> &
    Record<HeaderSlot, ComponentType<{ state: WorkspaceState }>>
>;

const features = Object.entries(
  import.meta.glob<Actions>("./features/*/actions.tsx", { eager: true }),
).toSorted(([a], [b]) => a.localeCompare(b));

export function ActionSlot(
  props:
    | ({ name: FileSlot } & FileAction)
    | { name: HeaderSlot; state: WorkspaceState },
) {
  return features.map(([id, actions]) => {
    if ("file" in props) {
      const Action = actions[props.name];
      return (
        Action && <Action key={id} file={props.file} state={props.state} />
      );
    }
    const Action = actions[props.name];
    return Action && <Action key={id} state={props.state} />;
  });
}
