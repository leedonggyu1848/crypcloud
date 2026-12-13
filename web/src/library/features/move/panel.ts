import { panelBody } from "../../featureProps";
import { MovePanel } from "./MovePanel";
import type { PanelDefinition } from "../../panels";
export const moveFields = [
  "items",
  "selected",
  "folders",
  "path",
  "run",
  "mark",
  "toggle",
  "busy",
  "close",
] as const;

export const panelId = "feature:move";
export default {
  id: panelId,
  title: "파일 이동",
  Content: panelBody(moveFields, MovePanel),
} satisfies PanelDefinition;
