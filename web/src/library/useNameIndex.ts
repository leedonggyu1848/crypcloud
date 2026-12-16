import { SESSION_RESET_EVENT } from "../shared/sessionEvents";
import { displayFolders, openFolders } from "./folderNames";
import { useEffect, useMemo, useState } from "react";
import type { Library } from "../api/schemas";
import { lock } from "../vault/keys";
import { nameIndex } from "./nameIndex";
import { StoreChanged } from "./pages";
import { observeLibrary } from "./observations";
import { MetadataConflict } from "../shared/highWater";
import { ZodError } from "zod";
import type { useLibrary } from "./useLibrary";

const empty = {
  files: [] as Library["files"],
  names: new Map<string, string>(),
  failed: new Set<string>(),
};
type NameSource = Pick<Library, "vaultId" | "files" | "folders">;
type Resolved<T extends NameSource = Library> = typeof empty & {
  data: T;
  account: string;
  opened: boolean;
  warning?: string;
};
type Source = ReturnType<typeof useLibrary>;

// Keep decrypted names out of React Query. Browse and index have independent
// lifetimes so leaving the index releases even its last successful snapshot.
function useResolved<T extends NameSource>(
  account: string,
  data: T | undefined,
  opened: boolean,
  ready: boolean,
) {
  const [resolved, publish] = useState<Resolved<T>>();
  const current =
    data &&
    resolved?.account === account &&
    resolved.opened === opened &&
    resolved.data.vaultId === data.vaultId
      ? resolved
      : undefined;
  if (resolved && !current) publish(undefined);
  useEffect(() => {
    if (!ready || !data || current?.data === data) return undefined;
    const controller = new AbortController();
    const stop = () => controller.abort();
    window.addEventListener(SESSION_RESET_EVENT, stop);
    const { signal } = controller;
    const scope = { account, opened, vaultId: data.vaultId };
    void observeLibrary(
      scope,
      data,
      signal,
      current?.warning ? undefined : current,
    )
      .then((result) => {
        if (signal.aborted) return undefined;
        return publish({ ...result, data, account, opened });
      })
      .catch((error: unknown) => {
        if (!signal.aborted)
          publish({
            ...empty,
            data,
            account,
            opened,
            warning:
              error instanceof Error
                ? error.message
                : "파일 정보를 확인하지 못했습니다.",
          });
      });
    return () => {
      stop();
      window.removeEventListener(SESSION_RESET_EVENT, stop);
    };
  }, [account, opened, data, current, ready]);
  return verifiedPrefix(current, data);
}

function verifiedPrefix<T extends NameSource>(
  current: Resolved<T> | undefined,
  data: T | undefined,
) {
  // Keep the verified prefix mounted while validating a new cursor page.
  if (
    current &&
    data &&
    current.data.files.length < data.files.length &&
    current.data.files.every((file, i) => data.files[i] === file)
  )
    return current;
  return current?.data === data ? current : undefined;
}

// Directory refreshes may arrive independently of a file page. Only reuse
// matching envelopes within the same account, vault and unlocked session.
function useFolderDisplay(
  account: string,
  vaultId: string | undefined,
  folders: Library["folders"] | undefined,
  opened: boolean,
) {
  const [cache, update] = useState<{
    account: string;
    vaultId: string;
    folders: Library["folders"];
    names: Map<string, string>;
  }>();
  const current =
    opened && cache?.account === account && cache.vaultId === vaultId
      ? cache
      : undefined;
  if (cache && !current) update(undefined);
  useEffect(() => {
    if (!opened || !vaultId || !folders || current?.folders === folders)
      return undefined;
    let active = true;
    const stop = () => {
      active = false;
    };
    window.addEventListener(SESSION_RESET_EVENT, stop);
    void openFolders(folders, () => active, current?.names).then((names) => {
      if (active) return update({ account, vaultId, folders, names });
      return undefined;
    });
    return () => {
      stop();
      window.removeEventListener(SESSION_RESET_EVENT, stop);
    };
  }, [account, vaultId, folders, opened, current]);
  const pending = opened && current?.folders !== folders;
  const display = useMemo(
    () =>
      opened && folders
        ? displayFolders(folders, current?.names ?? empty.names, pending)
        : folders,
    [folders, opened, current, pending],
  );
  return { display, pending };
}

function useSnapshot(
  { account, requested, indexQuery }: Source,
  opened: boolean,
) {
  const { data, error, fetching } = indexQuery;
  const resolved = useResolved(
    account,
    requested ? data : undefined,
    opened,
    !fetching && !error,
  );
  const snapshot = resolved?.warning ? undefined : resolved?.data;
  const { display, pending } = useFolderDisplay(
    account,
    data?.vaultId,
    data?.folders,
    opened,
  );
  const complete = useMemo(() => {
    if (!requested || !snapshot || !display || pending) return undefined;
    const { names, failed } = resolved ?? empty;
    return nameIndex(
      account,
      { ...snapshot, files: resolved!.files, folders: display },
      names,
      failed,
    );
  }, [requested, account, snapshot, resolved, display, pending]);
  const index = useMemo(() => {
    if (!requested) return { status: "idle" } as const;
    if (complete)
      return {
        status: "complete",
        ...complete,
        refreshing: fetching || snapshot !== data,
        refreshError: error,
      } as const;
    if (error) return { status: "error" } as const;
    return { status: "syncing" } as const;
  }, [requested, complete, fetching, snapshot, data, error]);
  return { index, warning: resolved?.warning };
}

export function useNameIndex(source: Source) {
  const { account, data, requestIndex, indexQuery } = source;
  const [scope, unlock] = useState<{ account: string; vaultId: string }>();
  const changed =
    scope &&
    (indexQuery.error instanceof StoreChanged ||
      account !== scope.account ||
      (data && data.vaultId !== scope.vaultId));
  const opened = !!scope && !changed;
  function setOpened(value: boolean) {
    // Changing key state must not promote a previously cached response.
    source.keyChanged();
    if (!value) {
      lock();
      requestIndex(false);
    }
    unlock(value && data ? { account, vaultId: data.vaultId } : undefined);
  }
  useEffect(() => {
    const clear = () => unlock(undefined);
    if (changed) {
      lock();
      clear();
    }
    window.addEventListener(SESSION_RESET_EVENT, clear);
    return () => window.removeEventListener(SESSION_RESET_EVENT, clear);
  }, [changed]);
  const current = useResolved(
    account,
    data,
    opened,
    !source.isFetching && !source.error,
  );
  const names = useMemo(
    () => Object.fromEntries(current?.names ?? empty.names),
    [current],
  );
  const { index, warning } = useSnapshot(source, opened);
  const blocked = useWarning(source, current?.warning ?? warning);
  return {
    index,
    keyScope: scope,
    opened,
    setOpened,
    names,
    failed: current?.failed,
    page: useCheckedPage(source, current, index, opened),
    warning: blocked,
  };
}

function useWarning(source: Source, problem?: string) {
  const [blocked, block] = useState<string>();
  for (const error of [source.error, source.indexQuery.error]) {
    if (error instanceof MetadataConflict) problem = error.message;
    if (error instanceof ZodError)
      problem =
        "파일 정보가 올바르지 않아 변경을 중지했습니다. 목록을 새로 고치세요.";
  }
  if (problem && !blocked) block(problem);
  return blocked;
}

function useCheckedPage(
  source: Source,
  current: Resolved | undefined,
  index: ReturnType<typeof useSnapshot>["index"],
  opened: boolean,
) {
  const { directories, vaultSearch, isFetching } = source;
  const data = current?.warning ? undefined : current?.data;
  const { display } = useFolderDisplay(
    source.account,
    source.data?.vaultId,
    directories,
    opened,
  );
  const checked = useMemo(
    () =>
      data && display
        ? { ...data, files: current!.files, folders: display }
        : undefined,
    [data, display, current],
  );
  const validating = source.data !== data;
  const displayOnly =
    validating ||
    isFetching ||
    (vaultSearch &&
      (index.status !== "complete" ||
        index.refreshing ||
        !!index.refreshError));
  return { checked, validating, displayOnly };
}
