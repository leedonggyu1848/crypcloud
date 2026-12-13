import { defaults, fileFilters, paths } from "./indexView";
import { create } from "zustand";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLibrary } from "./useLibrary";

import type { UploadRow } from "./uploads";
import { openNames } from "./names";
import { lock } from "../vault/keys";
import { restore, TEXT_LIMIT } from "../transfer/restore";
import { visibleEntries, useLayout, type Panel, type View } from "./library";
import type { snapshotSchema, Folder } from "../api/schemas";
function usePanelEffects(
  opened: boolean,
  data: ReturnType<typeof snapshotSchema.parse> | undefined,
  panel: Panel | undefined,
  rename: (names: Record<string, string>) => void,
  setFailed: (names: Set<string>) => void,
) {
  const [indexed, index] = useState<typeof data>();
  const input = useRef<HTMLInputElement>(null);
  const cache = useRef(new Map<string, string>());
  useEffect(() => {
    let active = true;
    if (!opened) {
      cache.current.clear();
    }
    if (opened && data) {
      void openNames(data.files, () => active, cache.current).then((result) => {
        if (!active || !result) return;
        cache.current = result.names;
        index(data);
        rename(Object.fromEntries(result.names));
        return setFailed(result.failed);
      });
    }
    return () => {
      active = false;
    };
  }, [opened, data, rename, setFailed]);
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
  return { input, decrypting: opened && indexed !== data };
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
function sorted(options: typeof defaults) {
  return (
    options.global ||
    options.sort !== "modified" ||
    options.ascending ||
    fileFilters(options)
  );
}
function useIndex(panel: Panel | undefined, multi: boolean) {
  const [folder, go] = useState(""),
    [filter, choose] = useState(0),
    [search, query] = useState("");
  const [opened, setOpened] = useState(false),
    [names, rename] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState(new Set<string>());
  const [options, configure] = useState(defaults);
  const full = sorted(options) || !!search.trim() || multi || filter !== 0;
  const library = useLibrary(
    options.global ? "" : folder,
    options.global ? undefined : filter === 4,
    full,
  );
  const { data } = library;
  const { input, decrypting } = usePanelEffects(
    opened,
    data,
    panel,
    rename,
    setFailed,
  );
  const syncing = library.hasNextPage || library.isFetching || decrypting;
  const path = useMemo(() => paths(data?.folders ?? []), [data]);
  const ready = full && (library.hasNextPage || decrypting) ? undefined : data;
  const entries = useMemo(
    () =>
      visibleEntries(
        ready,
        folder,
        search,
        filter,
        opened ? names : {},
        opened ? failed : undefined,
        options,
      ),
    [ready, folder, search, filter, names, opened, failed, options],
  );
  return {
    ...entries,
    ...library,
    options,
    configure,
    path,
    syncing,
    folder,
    go,
    filter,
    choose,
    search,
    query,
    opened,
    setOpened,
    rename,
    input,
  };
}
export function useWorkspace(logout: () => Promise<void>) {
  const layout = useLayout();
  const [panel, show] = useState<Panel>(),
    [item, pick] = useState<View>(),
    [dir, edit] = useState<Folder>();
  const [uploads, setUploads] = useState<UploadRow[]>([]);
  const [stream, enableStream] = useState(false);
  const [selected, mark] = useState<ReadonlySet<string>>(() => new Set());
  const [multi, toggle] = useState(false);

  const library = useIndex(panel, multi);
  const { go, choose, query, configure, filter, opened } = library;
  const { busy, progress, notify, message, control, execute } = useOperation(
    library.refetch,
  );
  const run = (job: (signal: AbortSignal) => Promise<unknown>, keep = false) =>
    execute(
      close,
      job,
      keep,
      true,
      panel === "업로드" || multi || filter === 4 || panel === "파일 정보",
    );
  const read = (job: (signal: AbortSignal) => Promise<unknown>, keep = false) =>
    execute(close, job, keep, false);
  const needsKey = (f: View) => f.mode === "ENCRYPTED" && !opened;
  const { open, preview, display } = usePreview(needsKey, show, read, progress);
  function close() {
    enableStream(false);
    show(undefined);
    display(undefined);
    setUploads([]);

    pick(undefined);
    edit(undefined);
  }
  function nav(id: string, index = 0) {
    toggle(false);
    mark(new Set());
    configure(defaults);
    go(id);
    choose(index);
    query("");
    notify("");
  }
  function start(batch: File[], replacement?: View) {
    notify("");
    pick(replacement);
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
    ...library,
    ...layout,
    panel,
    show,
    item,
    pick,
    dir,
    edit,
    message,
    notify,
    busy,
    progress,
    uploads,
    setUploads,
    preview,
    stream,
    enableStream,
    control,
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
