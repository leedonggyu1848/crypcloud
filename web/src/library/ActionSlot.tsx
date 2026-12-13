import type { ComponentType } from "react";

import type { View } from "./library";

type FileAction = { file: View };
type FileSlot =
  "More" | "Row" | "Help" | "Original" | "Summary" | "Tools" | "Details";
type HeaderSlot = "Toolbar" | "Selection";
type Actions = Partial<
  Record<FileSlot, ComponentType<FileAction>> &
    Record<HeaderSlot, ComponentType>
>;

const features = Object.entries(
  import.meta.glob<Actions>("./features/*/actions.tsx", { eager: true }),
).toSorted(([a], [b]) => a.localeCompare(b));

export function ActionSlot(
  props: ({ name: FileSlot } & FileAction) | { name: HeaderSlot },
) {
  return features.map(([id, actions]) => {
    if ("file" in props) {
      const Action = actions[props.name];
      return Action && <Action key={id} file={props.file} />;
    }
    const Action = actions[props.name];
    return Action && <Action key={id} />;
  });
}
