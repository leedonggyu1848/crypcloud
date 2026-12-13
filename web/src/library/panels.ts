import type { ComponentType } from "react";
import type { WorkspaceState } from "./useWorkspace";
import { panelTitles, type ExtensionId, type Panel } from "./library";
export type PanelDefinition = {
  id: ExtensionId;
  title: string;
  Content: ComponentType<WorkspaceState>;
};
const extensions = import.meta.glob<PanelDefinition>("./features/*/panel.ts", {
  eager: true,
  import: "default",
});
const panels = new Map<Panel, PanelDefinition>();
for (const panel of Object.values(extensions)) {
  if (!panel.id.startsWith("feature:") || panels.has(panel.id))
    throw Error("Invalid panel ID: " + panel.id);
  panels.set(panel.id, panel);
}
export const panelEntries = [...panels.values()];
function builtIn(id: Panel): id is keyof typeof panelTitles {
  return Object.hasOwn(panelTitles, id);
}
export function panelTitle(id: Panel) {
  return builtIn(id) ? panelTitles[id] : panels.get(id)?.title;
}
