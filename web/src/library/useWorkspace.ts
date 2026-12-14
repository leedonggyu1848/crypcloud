import { useUploadQueue } from "./features/upload";
import { useState } from "react";
import { useOperation } from "./useOperation";
import { useListing } from "./listing";
import { allFiles } from "./sections";

import { filePanel, refreshOnFailure } from "./panels";
import { usePreview } from "./usePreview";

import { useLayout, type Panel, type View } from "./library";
export function useWorkspace(logout: () => Promise<void>) {
  const layout = useLayout();
  const [folder, go] = useState(""),
    [filter, choose] = useState(allFiles);
  const [selected, mark] = useState<ReadonlySet<string>>(() => new Set());
  const [multi, toggle] = useState(false);

  const { start, reset, ...dialog } = useDialog();
  const { panel, show, item, editingId } = dialog;
  const { library, ...results } = useListing({
    folder,
    filter,
    multi,
    panel,
    clearSelection: () => mark(new Set()),
  });
  const { opened, resetFilters, trash, query } = results;
  const uploadQueue = useUploadQueue(
    { folders: results.folders, refetch: library.refetch },
    opened,
    results.warning,
  );
  const operation = useOperation(
    library,
    results.warning,
    opened,
    panel,
    item,
    mayPartiallyChange(panel, multi, trash),
    close,
  );
  const { read, progress, notify } = operation;
  const needsKey = (f: View) => f.mode === "ENCRYPTED" && !opened;
  const { open, preview, display } = usePreview(needsKey, show, read, progress);
  function close() {
    reset();
    display(undefined);
  }
  function nav(id: string, section = allFiles) {
    toggle(false);
    mark(new Set());
    // The index can include folders created after the browse tree was loaded.
    if (library.vaultSearch) void library.refreshDirectories();
    library.requestIndex(false);
    resetFilters();
    go(id);
    choose(section);
    query("");
    notify("");
  }
  return {
    ...results,
    ...library,
    ...layout,
    folder,
    filter,
    ...dialog,
    dir: editingId
      ? results.folders.find((f) => f.id === editingId)
      : undefined,
    ...operation,
    uploadQueue,
    enqueue: uploadQueue.submit,
    preview,
    selected,
    mark,
    multi,
    toggle,
    close,
    nav,
    openFiles: (batch: File[], replacement?: View) => {
      if (!filePanel) return;
      notify("");
      start(filePanel.id, batch, replacement);
    },
    needsKey,
    open,
    logout,
  };
}
export type WorkspaceState = ReturnType<typeof useWorkspace>;

function useDialog() {
  const [panel, show] = useState<Panel>(),
    [item, pick] = useState<View>(),
    [editingId, edit] = useState<string>();
  const [initialFiles, setInitialFiles] = useState<File[]>([]);
  const [resumePanel, resume] = useState<Panel>();
  function reset() {
    setInitialFiles([]);
    resume(undefined);
    show(undefined);
    pick(undefined);
    edit(undefined);
  }
  function start(id: Panel, batch: File[], replacement?: View) {
    pick(replacement);
    setInitialFiles(batch);
    show(id);
  }
  function requestKeys() {
    resume(panel);
    show("keys");
  }
  function resumeAfterUnlock() {
    if (resumePanel) show(resumePanel);
    resume(undefined);
  }
  return {
    panel,
    show,
    item,
    pick,
    editingId,
    edit,
    initialFiles,
    start,
    reset,
    resumePanel,
    requestKeys,
    resumeAfterUnlock,
  };
}

function mayPartiallyChange(
  panel: Panel | undefined,
  multi: boolean,
  trash: boolean,
) {
  return (
    panel === "newFolder" ||
    panel === "folder" ||
    refreshOnFailure(panel) ||
    panel === "file" ||
    multi ||
    trash
  );
}
