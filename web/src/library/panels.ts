import type { ComponentType } from "react";

import { panelTitles, type ExtensionId, type Panel } from "./library";
export type PanelDefinition = {
  id: ExtensionId;
  title: string;
  replacementTitle?: string;
  acceptsFiles?: boolean;
  refreshOnFailure?: boolean;
  Content: ComponentType;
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
export function registeredPanel(id?: Panel) {
  return id ? panels.get(id) : undefined;
}

function builtIn(id: Panel): id is keyof typeof panelTitles {
  return Object.hasOwn(panelTitles, id);
}
export function panelTitle(id: Panel, replacing = false) {
  if (builtIn(id)) return panelTitles[id];
  const panel = panels.get(id);
  return replacing && panel?.replacementTitle
    ? panel.replacementTitle
    : panel?.title;
}
const filePanels = panelEntries.filter((p) => p.acceptsFiles);
if (filePanels.length > 1)
  throw Error("Only one panel can accept dropped files");
export const filePanel = filePanels[0];
export function refreshOnFailure(id?: Panel) {
  return !!registeredPanel(id)?.refreshOnFailure;
}
