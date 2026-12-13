import { useEffect, useMemo, useState } from "react";
import type { Library } from "../api/schemas";
import { lock } from "../vault/keys";
import { nameIndex } from "./nameIndex";
import { StoreChanged } from "./pages";
import { openNames } from "./names";
import type { useLibrary } from "./useLibrary";

const empty = { names: new Map<string, string>(), failed: new Set<string>() };
type Resolved = typeof empty & { data: Library };

export function useNameIndex({
  account,
  data,
  isFetching,
  error,
  requested,
  requestIndex,
}: ReturnType<typeof useLibrary>) {
  const [scope, unlock] = useState<{ account: string; vaultId: string }>();
  const [resolved, publish] = useState<Resolved>();
  const changed =
    scope &&
    (error instanceof StoreChanged ||
      account !== scope.account ||
      (data && data.vaultId !== scope.vaultId));
  const opened = !!scope && !changed;
  function setOpened(value: boolean) {
    if (!value) {
      lock();
      requestIndex(false);
    }
    unlock(value && data ? { account, vaultId: data.vaultId } : undefined);
    publish(undefined);
  }
  useEffect(() => {
    function clear() {
      unlock(undefined);
      publish(undefined);
    }
    if (changed) {
      lock();
      clear();
    }
    window.addEventListener("session-reset", clear);
    return () => window.removeEventListener("session-reset", clear);
  }, [changed]);

  useEffect(() => {
    if (!opened || !data || resolved?.data === data) return undefined;
    let active = true;
    const stop = () => {
      active = false;
    };
    window.addEventListener("session-reset", stop);
    void openNames(data.files, () => active, resolved?.names).then((result) => {
      if (!active || !result) return undefined;
      return publish({ ...result, data });
    });
    return () => {
      stop();
      window.removeEventListener("session-reset", stop);
    };
  }, [opened, data, resolved]);

  const current = opened && resolved ? resolved : empty;
  const names = useMemo(() => Object.fromEntries(current.names), [current]);
  const pending = isFetching || (opened && resolved?.data !== data);
  const index = useMemo(() => {
    if (!requested) return { status: "idle" } as const;
    if (error) return { status: "error" } as const;
    if (pending || !data) return { status: "syncing" } as const;
    return {
      status: "complete",
      ...nameIndex(account, data, current.names, current.failed),
    } as const;
  }, [account, current, data, error, pending, requested]);
  return { index, opened, setOpened, names, failed: current.failed };
}
