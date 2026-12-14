import type { ReactNode } from "react";
import type { Folder, Item } from "../api/schemas";
import type { VideoOptions } from "../media/packageVideo";
import type { Quality } from "../media/renditions";
export type UploadRow = {
  file: File;
  secure: boolean;
  skipCopy?: boolean;
  includeBase?: boolean;
  heights?: Quality[];
  status: "대기" | "저장 완료" | "실패" | "취소";
  resumable?: boolean;
};

export type Batch = {
  uploads: UploadRow[];
  // An editor stays open while its replacement is published. It owns
  // conflict recovery instead of keeping a retryable copy in the queue.
  editor?: { signal: AbortSignal; finish: (error?: unknown) => void };
  plans?: Map<File, VideoOptions>;
  folder: string;
  protectFolders: boolean;
  vaultId: string;
  item?: Item;
  guard: (items: Item[], signal: AbortSignal) => Promise<void>;
};
export type Environment = {
  folders: Folder[];
  refetch: () => Promise<void>;
};

type UploadHook = (
  environment: Environment,
  opened: boolean,
  warning?: string,
) => {
  submit: (batch: Batch) => void;
  hasJobs: () => boolean;
  status: ReactNode;
};
const providers = Object.values(
  import.meta.glob<UploadHook>("./features/*/uploadQueue.ts", {
    eager: true,
    import: "default",
  }),
);
if (providers.length > 1)
  throw Error("Only one upload queue can own file transfers");
const empty: UploadHook = () => ({
  submit: () => {
    throw Error("업로드 기능이 없습니다.");
  },
  hasJobs: () => false,
  status: null,
});
export const useUploadQueue = providers[0] ?? empty;
