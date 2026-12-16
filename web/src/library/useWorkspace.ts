import { mayLeave, guardLeave } from "./text/leave";
import { useUploadQueue } from "./uploadQueue";
import { useState } from "react";
import type { MenuVisit } from "./navigation";
import { useOperation } from "./useOperation";
import { useListing } from "./listing";
import { allFiles } from "./sections";

import { filePanel, refreshOnFailure } from "./panels";
import { usePreview } from "./usePreview";

import { useLayout, type Panel, type View } from "./library";
import type { DialogSection } from "./libraryActions";
export function useWorkspace(logout: () => Promise<void>) {
  const layout = useLayout();
  const [folder, go] = useState(""),
    [filter, choose] = useState(allFiles);
  const [selected, mark] = useState<ReadonlySet<string>>(() => new Set());
  const [multi, toggle] = useState(false);

  const { start, reset, ...dialog } = useDialog();
  const { panel, item, editingId } = dialog;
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
    guardLeave(dismiss),
  );
  const { notify } = operation;
  const { display, open, ...preview } = usePreview(dialog, operation, opened);
  if (panel === "preview" && item && preview.needsKey(item)) reset();
  function dismiss() {
    reset();
    display(undefined);
  }
  function nav(id: string, section = allFiles) {
    if (panel === "preview") dismiss();
    dialog.setMenu(undefined);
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
    ...preview,
    selected,
    mark,
    multi,
    toggle,
    close: guardLeave(dismiss),
    dismiss,
    nav: guardLeave(nav),
    open: guardLeave(open),
    // History already checked the draft before restoring the entire visit.
    restoreVisit: { nav, open },
    openFiles: fileOpener(start, notify, display),
    logout: async () => {
      if (await mayLeave()) await logout();
    },
  };
}
export type WorkspaceState = ReturnType<typeof useWorkspace>;

function useDialog() {
  const [panel, setPanel] = useState<Panel>(),
    [dialogSection, setDialogSection] = useState<DialogSection>(),
    [item, pick] = useState<View>(),
    [editingId, edit] = useState<string>();
  const [menu, setMenu] = useState<MenuVisit>();
  const [initialFiles, setInitialFiles] = useState<File[]>([]);
  const [resumePanel, resume] = useState<Panel>();
  function show(next?: Panel, section?: DialogSection) {
    setPanel(next);
    setDialogSection(section);
  }
  function reset() {
    setMenu(undefined);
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
  function resumeDialog() {
    if (resumePanel) show(resumePanel);
    resume(undefined);
  }
  return {
    panel,
    dialogSection,
    show,
    item,
    pick,
    editingId,
    edit,
    initialFiles,
    menu,
    setMenu,
    start,
    reset,
    resumePanel,
    requestKeys,
    resumeDialog,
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

function fileOpener(
  start: ReturnType<typeof useDialog>["start"],
  notify: (text: string) => void,
  display: (nothing: undefined) => void,
) {
  return guardLeave((batch: File[], replacement?: View) => {
    if (!filePanel) return;
    display(undefined);
    notify("");
    start(filePanel.id, batch, replacement);
  });
}
