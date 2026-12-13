import { useEffect, useMemo, useState } from "react";
import type { Library } from "../api/schemas";
import { lock } from "../vault/keys";
import { nameIndex } from "./nameIndex";
import { StoreChanged } from "./pages";
import { openNames } from "./names";
import type { useLibrary } from "./useLibrary";

const empty = { names: new Map<string, string>(), failed: new Set<string>() };
type Resolved = typeof empty & { data: Library; account: string };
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
    void openNames(data.files, () => active, current?.names).then((result) => {
      if (!active || !result) return undefined;
      return publish({ ...result, data, account });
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
  const snapshot = opened ? resolved?.data : data;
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
        refreshing: fetching || snapshot !== data,
        refreshError: error,
      } as const;
    if (error) return { status: "error" } as const;
    return { status: "syncing" } as const;
  }, [requested, complete, fetching, snapshot, data, error]);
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
  const current = useResolved(account, data, opened) ?? empty;
  const names = useMemo(() => Object.fromEntries(current.names), [current]);
  const index = useSnapshot(source, opened);
  return { index, opened, setOpened, names, failed: current.failed };
}
