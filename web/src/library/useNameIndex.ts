import { displayFolders, openFolders } from "./folderNames";
import { useEffect, useMemo, useState } from "react";
import type { Library } from "../api/schemas";
import { lock } from "../vault/keys";
import { nameIndex } from "./nameIndex";
import { StoreChanged } from "./pages";
import { openNames } from "./names";
import type { useLibrary } from "./useLibrary";

const empty = {
  folderNames: new Map<string, string>(),
  names: new Map<string, string>(),
  failed: new Set<string>(),
};
type Resolved = typeof empty & {
  display: Library;
  data: Library;
  account: string;
};
type Source = ReturnType<typeof useLibrary>;

// Keep decrypted names out of React Query. Browse and index have independent
// lifetimes so leaving the index releases even its last successful snapshot.
function useResolved(
  account: string,
  data: Library | undefined,
  opened: boolean,
) {
  const [resolved, publish] = useState<Resolved>();
  const current =
    opened &&
    data &&
    resolved?.account === account &&
    resolved.data.vaultId === data.vaultId
      ? resolved
      : undefined;
  if (resolved && !current) publish(undefined);
  useEffect(() => {
    if (!opened || !data) return undefined;
    if (current?.data === data) return undefined;
    let active = true;
    const stop = () => {
      active = false;
    };
    window.addEventListener("session-reset", stop);
    void Promise.all([
      openNames(data.files, () => active, current?.names),
      openFolders(data.folders, () => active, current?.folderNames),
    ]).then(([result, folderNames]) => {
      if (!active || !result) return undefined;
      return publish({
        ...result,
        folderNames,
        display: {
          ...data,
          folders: displayFolders(data.folders, folderNames),
        },
        data,
        account,
      });
    });
    return () => {
      stop();
      window.removeEventListener("session-reset", stop);
    };
  }, [account, opened, data, current]);
  return current;
}

function useSnapshot(
  { account, requested, indexQuery }: Source,
  opened: boolean,
) {
  const { data, error, fetching } = indexQuery;
  const resolved = useResolved(account, requested ? data : undefined, opened);
  // Once a new index arrives, stale folder names must not survive an
  // envelope change while the file names are still being authenticated.
  const snapshot = useMemo(() => {
    if (!opened) return data;
    if (!resolved || !data) return undefined;
    if (resolved.data.folders === data.folders) return resolved.display;
    const folders = displayFolders(data.folders, resolved.folderNames, true);
    return { ...resolved.display, folders };
  }, [data, opened, resolved]);
  const complete = useMemo(() => {
    if (!requested || !snapshot) return undefined;
    const { names, failed } = resolved ?? empty;
    return nameIndex(account, snapshot, names, failed);
  }, [requested, account, snapshot, resolved]);
  return useMemo(() => {
    if (!requested) return { status: "idle" } as const;
    if (complete)
      return {
        status: "complete",
        ...complete,
        refreshing: fetching || (opened ? resolved?.data : snapshot) !== data,
        refreshError: error,
      } as const;
    if (error) return { status: "error" } as const;
    return { status: "syncing" } as const;
  }, [requested, complete, fetching, snapshot, data, error, opened, resolved]);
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
    window.addEventListener("session-reset", clear);
    return () => window.removeEventListener("session-reset", clear);
  }, [changed]);
  const resolved = useResolved(account, data, opened);
  const current = resolved ?? empty;
  const names = useMemo(() => Object.fromEntries(current.names), [current]);
  const index = useSnapshot(source, opened);
  const display = useMemo(() => {
    if (!opened || !data) return data;
    if (resolved?.data === data) return resolved.display;
    if (resolved?.data.folders === data.folders)
      return { ...data, folders: resolved.display.folders };
    return {
      ...data,
      folders: displayFolders(data.folders, current.folderNames, true),
    };
  }, [opened, data, resolved, current.folderNames]);
  return {
    display,
    index,
    opened,
    setOpened,
    names,
    failed: current.failed,
  };
}
