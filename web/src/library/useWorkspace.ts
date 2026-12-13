import { folderOrder } from "./folderNames";
import { sortFiles, type Sort } from "./sort";
import { create } from "zustand";
import { useEffect, useMemo, useRef, useState } from "react";
import { emptyFilters, filePredicate } from "./search";
import { useLibrary } from "./useLibrary";

import type { UploadRow } from "./uploads";
import { useNameIndex } from "./useNameIndex";
import { lock } from "../vault/keys";
import { restore, TEXT_LIMIT } from "../transfer/restore";
import { visibleEntries, useLayout, type Panel, type View } from "./library";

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
export const usePercent = create<number>(() => 0);
const reportProgress = (value: number) => usePercent.setState(value);
function useOperation(refetch: () => Promise<unknown>) {
  const [message, notify] = useState(""),
    [busy, wait] = useState(false);
  const control = useRef(new AbortController());
  useEffect(() => {
    const stop = () => control.current.abort();
    window.addEventListener("session-reset", stop);
    return () => {
      window.removeEventListener("session-reset", stop);
      stop();
      lock();
    };
  }, []);
  async function execute(
    close: () => void,
    job: (signal: AbortSignal) => Promise<unknown>,
    keep = false,
    refresh = true,
    partial = false,
  ) {
    if (busy) return;
    control.current = new AbortController();
    let dirty = partial;
    wait(true);
    notify("");
    reportProgress(0);
    try {
      await job(control.current.signal);
      dirty = true;
      if (!keep) close();
    } catch (e) {
      if (e instanceof Error && e.name !== "AbortError")
        notify(
          e instanceof TypeError
            ? "연결을 확인하고 다시 시도하세요."
            : e.message,
        );
    } finally {
      try {
        if (refresh && dirty) await refetch();
      } finally {
        wait(false);
        reportProgress(0);
      }
    }
  }
  return { busy, progress: reportProgress, notify, message, control, execute };
}
function usePreview(
  needsKey: (item: View) => boolean,
  show: (panel: Panel) => void,
  run: (
    job: (signal: AbortSignal) => Promise<void>,
    keep: boolean,
  ) => Promise<void>,
  progress: (n: number) => void,
) {
  const [preview, display] = useState<{
    url?: string;
    text?: string;
    truncated?: boolean;
    mime: string;
  }>();
  useEffect(
    () => () => {
      if (preview?.url) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );
  function open(f: View) {
    if (needsKey(f)) {
      show("키 관리");
      return;
    }
    void run(async (signal) => {
      if (f.playback) {
        display({ mime: "stream" });
        show("원본 열기");
        return;
      }
      const blob = await restore(f, signal, progress, true);
      if (!blob) return;
      const mime = blob.type;
      if (mime.startsWith("text/") || mime === "application/json")
        display({
          text: await blob.text(),
          truncated: f.size > TEXT_LIMIT,
          mime,
        });
      else if (
        /^image\/(png|webp|jpeg|avif|gif)$/.test(mime) ||
        mime.startsWith("video/")
      )
        display({ url: URL.createObjectURL(blob), mime });
      else throw Error("지원되지 않는 형식입니다. 원본 다운로드를 이용하세요.");
      show("원본 열기");
    }, true);
  }

  return { open, preview, display };
}
function useSearch(
  folder: string,
  filter: number,
  search: string,
  multi: boolean,
) {
  const [filters, setFilters] = useState(emptyFilters);
  const [sort, setSort] = useState<Sort>({
    field: "modified",
    ascending: false,
  });
  const custom = sort.field !== "modified" || sort.ascending;
  const filtered = Object.values(filters).some(Boolean);
  const library = useLibrary(
    folder,
    filter === 4,
    custom || filtered || !!search.trim() || multi || filter !== 0,
  );
  const { vaultSearch } = library;
  const {
    display: data,
    index,
    opened,
    setOpened,
    names,
    failed,
  } = useNameIndex(library);
  const descendingName = sort.field === "name" && !sort.ascending;
  const results = useMemo(() => {
    if (!vaultSearch) return undefined;
    return index.status === "complete"
      ? { ...index.search(search, descendingName), tree: index.folders }
      : { items: [], dirs: [] };
  }, [vaultSearch, index, search, descendingName]);
  const entries = useMemo(
    () => visibleEntries(data, folder, search, filter, names, failed, results),
    [data, folder, search, filter, names, failed, results],
  );
  const dirs = useMemo(
    () =>
      vaultSearch
        ? entries.dirs
        : entries.dirs.toSorted(folderOrder(descendingName)),
    [vaultSearch, entries.dirs, descendingName],
  );
  const sorting = custom && library.hasNextPage;
  const items = useMemo(() => {
    if (sorting) return [];
    const visible = filtered
      ? entries.items.filter(filePredicate(filters))
      : entries.items;
    // The vault index owns its decrypted names independently of the folder.
    if (vaultSearch && sort.field === "name") return visible;
    // Local pages already follow the default server cursor order.
    return custom || vaultSearch ? sortFiles(visible, sort, names) : visible;
  }, [
    entries.items,
    filtered,
    filters,
    sorting,
    custom,
    vaultSearch,
    sort,
    names,
  ]);
  return {
    sort,
    setSort,
    sorting,
    ...entries,
    library,
    index,
    opened,
    setOpened,
    items,
    dirs: filtered ? [] : dirs,
    filters,
    filtered,
    setFilters,
  };
}
export function useWorkspace(logout: () => Promise<void>) {
  const layout = useLayout();
  const [folder, go] = useState(""),
    [filter, choose] = useState(0),
    [search, query] = useState("");
  const [panel, show] = useState<Panel>(),
    [item, pick] = useState<View>(),
    [editingId, edit] = useState<string>();
  const [uploads, setUploads] = useState<UploadRow[]>([]);
  const [protectFolders, setProtectFolders] = useState(false);
  const [stream, enableStream] = useState(false);
  const [selected, mark] = useState<ReadonlySet<string>>(() => new Set());
  const [multi, toggle] = useState(false);

  const { library, ...results } = useSearch(folder, filter, search, multi);
  const { opened, setFilters, trash } = results;
  const { busy, progress, notify, message, control, execute } = useOperation(
    library.refetch,
  );
  const input = usePanelEffects(panel);
  const partial =
    panel === "새 폴더" ||
    panel === "폴더 관리" ||
    panel === "업로드" ||
    panel === "파일 정보" ||
    multi ||
    trash;
  const run = (job: (signal: AbortSignal) => Promise<unknown>, keep = false) =>
    execute(close, job, keep, true, partial);
  const read = (job: (signal: AbortSignal) => Promise<unknown>, keep = false) =>
    execute(close, job, keep, false);
  const needsKey = (f: View) => f.mode === "ENCRYPTED" && !opened;
  const { open, preview, display } = usePreview(needsKey, show, read, progress);
  function close() {
    enableStream(false);
    setProtectFolders(false);
    show(undefined);
    display(undefined);
    setUploads([]);

    pick(undefined);
    edit(undefined);
  }
  function nav(id: string, section = 0) {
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
  function start(batch: File[], replacement?: View) {
    notify("");
    pick(replacement);
    if (!batch.some((file) => file.webkitRelativePath))
      setProtectFolders(false);
    setUploads(batch.map((file) => ({ file, secure: true, status: "대기" })));
    show("업로드");
  }

  function save(f: View) {
    if (needsKey(f)) {
      show("키 관리");
      return;
    }
    void read((signal) => restore({ ...f, name: f.display }, signal, progress));
  }
  return {
    ...results,
    ...library,
    ...layout,
    folder,
    filter,
    search,
    query,
    panel,
    show,
    item,
    pick,
    dir: editingId
      ? results.folders.find((f) => f.id === editingId)
      : undefined,
    edit,
    message,
    notify,
    busy,
    progress,
    uploads,
    setUploads,
    preview,
    protectFolders,
    setProtectFolders,
    stream,
    enableStream,
    control,
    input,
    selected,
    mark,
    multi,
    toggle,
    close,
    nav,
    start,
    run,
    read,
    needsKey,
    save,
    open,
    logout,
  };
}
export type WorkspaceState = ReturnType<typeof useWorkspace>;
