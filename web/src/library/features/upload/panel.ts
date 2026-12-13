import { panelBody } from "../../featureProps";
import type { PanelDefinition } from "../../panels";
import { UploadPanel } from "./UploadPanel";
import { uploadFields } from "./useUploadDraft";
export default {
  id: "feature:upload",
  title: "업로드",
  replacementTitle: "원본 교체",
  acceptsFiles: true,
  refreshOnFailure: true,
  Content: panelBody(uploadFields, UploadPanel),
} satisfies PanelDefinition;
