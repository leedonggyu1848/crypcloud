import { useEffect, useMemo, useState } from "react";
import type { Library } from "../api/schemas";
import { lock } from "../vault/keys";
import { nameIndex } from "./nameIndex";
import { StoreChanged } from "./pages";
import { observeLibrary } from "./observations";
import { MetadataConflict } from "../shared/highWater";
import { ZodError } from "zod";
import type { useLibrary } from "./useLibrary";

const empty = { names: new Map<string, string>(), failed: new Set<string>() };
type Resolved = typeof empty & {
  data: Library;
  account: string;
  opened: boolean;
  warning?: string;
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
    data &&
    resolved?.account === account &&
    resolved.opened === opened &&
    resolved.data.vaultId === data.vaultId
      ? resolved
      : undefined;
  if (resolved && !current) publish(undefined);
  useEffect(() => {
    if (!data || current?.data === data) return undefined;
    const controller = new AbortController();
    const stop = () => controller.abort();
    window.addEventListener("session-reset", stop);
    const { signal } = controller;
    const scope = { account, opened, vaultId: data.vaultId };
    void observeLibrary(scope, data, signal, current?.names)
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
      window.removeEventListener("session-reset", stop);
    };
  }, [account, opened, data, current]);
  return verifiedPrefix(current, data);
}

function verifiedPrefix(
  current: Resolved | undefined,
  data: Library | undefined,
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

function useSnapshot(
  { account, requested, indexQuery }: Source,
  opened: boolean,
) {
  const { data, error, fetching } = indexQuery;
  const resolved = useResolved(account, requested ? data : undefined, opened);
  const snapshot = resolved?.warning ? undefined : resolved?.data;
  const complete = useMemo(() => {
    if (!requested || !snapshot) return undefined;
    const { names, failed } = resolved ?? empty;
    return nameIndex(account, snapshot, names, failed);
  }, [requested, account, snapshot, resolved]);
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
  const current = useResolved(account, data, opened);
  const names = useMemo(
    () => Object.fromEntries(current?.names ?? empty.names),
    [current],
  );
  const { index, warning } = useSnapshot(source, opened);
  const blocked = useWarning(source, current?.warning ?? warning);
  return {
    index,
    opened,
    setOpened,
    names,
    failed: current?.failed,
    checked: current && !current.warning ? current.data : undefined,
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
