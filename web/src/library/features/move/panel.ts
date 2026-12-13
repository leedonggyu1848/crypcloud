import { MovePanel } from "./MovePanel";
import type { PanelDefinition } from "../../panels";
export const panelId = "feature:move";
export default {
  id: panelId,
  title: "파일 이동",
  Content: MovePanel,
} satisfies PanelDefinition;
