import { createElement } from "react";
import { useUploadQueue } from "./queue";
import { UploadStatus } from "./UploadStatus";
import type { Environment } from "../../uploadQueue";

export default function useTransfers(
  environment: Environment,
  opened: boolean,
  warning?: string,
) {
  const queue = useUploadQueue(environment, opened, warning);
  return {
    submit: queue.submit,
    status: createElement(UploadStatus, { queue }),
  };
}
