import { create } from "zustand";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLibrary } from "./useLibrary";

import { keys, lock } from "../vault/keys";
import { restore } from "../transfer/restore";
import { visibleEntries, useLayout, type Panel, type View } from "./library";
import type { snapshotSchema, Folder } from "../api/schemas";
function usePanelEffects(
  opened: boolean,
  data: ReturnType<typeof snapshotSchema.parse> | undefined,
  panel: Panel | undefined,
  rename: (names: Record<string, string>) => void,
  notify: (message: string) => void,
) {
  const input = useRef<HTMLInputElement>(null);
  const cache = useRef(new Map<string, string>());
  useEffect(() => {
    let active = true;
    if (!opened) cache.current.clear();
    if (opened && data) {
      const decrypted = new Map<string, string>();
      const pending: string[] = [];
      for (const file of data.files) {
        if (file.mode !== "ENCRYPTED") continue;
        const value = cache.current.get(file.name);
        if (value !== undefined) decrypted.set(file.name, value);
        else pending.push(file.name);
      }
      async function processNames() {
        while (pending.length) {
          if (!active) return;
          await Promise.all(
            pending.splice(-32).map(async (name) => {
              decrypted.set(name, await keys().open("name", name));
            }),
          );
        }
        if (active) {
          cache.current = decrypted;
          rename(Object.fromEntries(decrypted));
        }
      }
      void processNames().catch(() => {
        if (active) notify("파일명 인증에 실패했습니다.");
      });
    }
    return () => {
      active = false;
    };
  }, [opened, data, rename, notify]);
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
  useEffect(
    () => () => {
      control.current.abort();
      lock();
    },
    [],
  );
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
      wait(false);
      reportProgress(0);
      if (refresh && dirty) await refetch();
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
        display({ text: await blob.text(), mime });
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
export function useWorkspace(logout: () => Promise<void>) {
  const { compact, grid } = useLayout();
  const [folder, go] = useState(""),
    [filter, choose] = useState(0),
    [search, query] = useState("");
  const [panel, show] = useState<Panel>(),
    [item, pick] = useState<View>(),
    [dir, edit] = useState<Folder>();
  const [opened, setOpened] = useState(false),
    [names, rename] = useState<Record<string, string>>({});
  const [files, select] = useState<File[]>([]),
    [modes, protect] = useState<boolean[]>([]);
  const [stream, enableStream] = useState(false);
  const [selected, mark] = useState<ReadonlySet<string>>(() => new Set());
  const [multi, toggle] = useState(false);

  const { data, refetch, error, more, hasNextPage, fetchNextPage } = useLibrary(
    folder,
    filter === 4,
    !!search.trim() || multi || (filter !== 0 && filter !== 4),
  );
  const { busy, progress, notify, message, control, execute } =
    useOperation(refetch);
  const input = usePanelEffects(opened, data, panel, rename, notify);
  const run = (job: (signal: AbortSignal) => Promise<unknown>, keep = false) =>
    execute(close, job, keep, true, panel === "업로드" || multi);
  const read = (job: (signal: AbortSignal) => Promise<unknown>, keep = false) =>
    execute(close, job, keep, false);
  const { open, preview, display } = usePreview(needsKey, show, read, progress);
  function close() {
    enableStream(false);
    show(undefined);
    display(undefined);
    select([]);
    protect([]);

    pick(undefined);
    edit(undefined);
  }
  function nav(id: string, index = 0) {
    toggle(false);
    mark(new Set());
    go(id);
    choose(index);
    query("");
    notify("");
  }
  function start(batch: File[], replacement?: View) {
    notify("");
    pick(replacement);
    select(batch);
    protect(batch.map(() => true));
    show("업로드");
  }
  function needsKey(f: View) {
    return f.mode === "ENCRYPTED" && !opened;
  }
  function save(f: View) {
    if (needsKey(f)) {
      show("키 관리");
      return;
    }
    void read((signal) => restore({ ...f, name: f.display }, signal, progress));
  }
  const entries = useMemo(
    () => visibleEntries(data, folder, search, filter, names),
    [data, folder, search, filter, names],
  );
  return {
    ...entries,
    more,
    hasNextPage,
    fetchNextPage,
    data,
    error,
    compact,
    grid,
    folder,
    filter,
    search,
    query,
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
    opened,
    setOpened,
    rename,
    files,
    modes,
    protect,
    preview,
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
