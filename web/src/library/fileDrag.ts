import type { DragEventHandler, PointerEventHandler, ReactNode } from "react";
import type { WorkspaceState } from "./useWorkspace";
import { select } from "./viewProps";

export const FILE_DRAG_TYPE = "application/x-crypcloud-files";

export function isInternalFileDrag(transfer: Pick<DataTransfer, "types">) {
  return transfer.types.includes(FILE_DRAG_TYPE);
}

const fields = [
  "items",
  "selected",
  "folder",
  "folders",
  "trash",
  "panel",
  "busy",
  "warning",
  "data",
  "error",
  "displayOnly",
  "run",
  "mark",
  "toggle",
  "notify",
  "opened",
] as const;

export type FileDragEnvironment = Pick<WorkspaceState, (typeof fields)[number]>;
export type FileDragHook = (environment: FileDragEnvironment) => {
  preview?: ReactNode;
  handlers?: {
    onPointerDownCapture: PointerEventHandler<HTMLElement>;
    onDragStart: DragEventHandler<HTMLElement>;
    onDragOverCapture: DragEventHandler<HTMLElement>;
    onDragLeave: DragEventHandler<HTMLElement>;
    onDropCapture: DragEventHandler<HTMLElement>;
  };
};

const providers = Object.values(
  import.meta.glob<FileDragHook>("./features/*/fileDrag.tsx", {
    eager: true,
    import: "default",
  }),
);
if (providers.length > 1)
  throw Error("Only one file drag provider can own item drops");
const useProvider: FileDragHook = providers[0] ?? (() => ({}));
export function useFileDrag(state: WorkspaceState) {
  return useProvider(select(state, fields));
}
