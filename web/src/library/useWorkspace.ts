import { useEffect, useRef, useState } from "react";
import { useOperation } from "./useOperation";
import { useSearch, emptyFilters } from "./features/search";
import { allFiles } from "./sections";

import { useUploadDraft } from "./features/upload";
import { usePreview } from "./usePreview";

import { useLayout, type Panel, type View } from "./library";
function usePanelEffects(panel: Panel | undefined) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const searchKey = (event: KeyboardEvent) => {
      if (!panel && event.key === "/" && event.target !== input.current) {
        event.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener("keydown", searchKey);
    return () => window.removeEventListener("keydown", searchKey);
  }, [panel]);
  return input;
}
export function useWorkspace(logout: () => Promise<void>) {
  const layout = useLayout();
  const [folder, go] = useState(""),
    [filter, choose] = useState(allFiles),
    [search, query] = useState("");
  const [selected, mark] = useState<ReadonlySet<string>>(() => new Set());
  const [multi, toggle] = useState(false);

  const { library, ...results } = useSearch(folder, filter, search, multi);
  const { opened, setFilters, trash } = results;
  const dialog = useDialog();
  const { panel, show, item, editingId } = dialog;
  const input = usePanelEffects(panel);
  const partial =
    panel === "newFolder" ||
    panel === "folder" ||
    panel === "upload" ||
    panel === "file" ||
    multi ||
    trash;
  const operation = useOperation(
    library,
    results.warning,
    opened,
    panel,
    item,
    partial,
    close,
  );
  const { read, progress, notify } = operation;
  const needsKey = (f: View) => f.mode === "ENCRYPTED" && !opened;
  const { open, preview, display } = usePreview(needsKey, show, read, progress);
  function close() {
    dialog.reset();
    display(undefined);
  }
  function nav(id: string, section = allFiles) {
    toggle(false);
    mark(new Set());
    // The index can include folders created after the browse tree was loaded.
    if (library.vaultSearch) void library.refreshDirectories();
    library.requestIndex(false);
    setFilters(emptyFilters);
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
    search,
    query,
    ...dialog,
    dir: editingId
      ? results.folders.find((f) => f.id === editingId)
      : undefined,
    ...operation,
    preview,
    input,
    selected,
    mark,
    multi,
    toggle,
    close,
    nav,
    start: (batch: File[], replacement?: View) => {
      notify("");
      dialog.start(batch, replacement);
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
  const { prepare, reset: clearUpload, ...draft } = useUploadDraft();
  function reset() {
    clearUpload();
    show(undefined);
    pick(undefined);
    edit(undefined);
  }
  function start(batch: File[], replacement?: View) {
    pick(replacement);
    prepare(batch);
    show("upload");
  }
  return { panel, show, item, pick, editingId, edit, ...draft, start, reset };
}
