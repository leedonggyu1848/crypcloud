import { panelBody } from "../../featureProps";
import type { PanelDefinition } from "../../panels";
import { downloadPanelId, downloadFields } from "./download";
import { DownloadPanel } from "./DownloadPanel";

export default {
  id: downloadPanelId,
  title: "선택 항목 다운로드",
  Content: panelBody([...downloadFields, "items", "selected"], DownloadPanel),
} satisfies PanelDefinition;
