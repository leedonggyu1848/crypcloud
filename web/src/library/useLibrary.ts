import { SESSION_RESET_EVENT } from "../shared/sessionEvents";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  useInfiniteQuery,
  useQueries,
  queryOptions,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { type Item, type Library } from "../api/schemas";
import { activeAccount } from "../api/http";
import { appendFiles, loadPage, nextCursor, StoreChanged } from "./pages";
import { MetadataConflict } from "../shared/highWater";
import { loadIndex, type IndexState } from "./indexSync";

function combine(pages: Library[] | undefined) {
  const head = pages?.[0];
  if (!head) return undefined;
  const files = new Map<string, Item>();
  for (const page of pages) {
    if (page.vaultId !== head.vaultId || !appendFiles(files, page.files))
      return new MetadataConflict();
  }
  return { ...head, files: [...files.values()] };
}

export function useLibrary(folder: string, trash: boolean, all: boolean) {
  const client = useQueryClient();
  const account = activeAccount();
  const [keyGeneration, setKeyGeneration] = useState(0);
  const tree = useQuery({
    queryKey: ["library", account, "directories"],
    queryFn: ({ signal, queryKey }) =>
      loadIndex(undefined, signal, client.getQueryData<IndexState>(queryKey)),
    select: (data) => data.folders,
  });
  const {
    data: pages,
    fetchNextPage,
    hasNextPage,
    fetchStatus,
    error,
  } = useInfiniteQuery({
    queryKey: ["library", account, "files", folder, trash, keyGeneration],
    // A fresh response identical to this tab's last result still needs
    // checking against advances made in other tabs.
    structuralSharing: false,
    gcTime: 0,
    initialPageParam: undefined as Pick<Item, "modified" | "id"> | undefined,
    queryFn: ({ pageParam, signal }) =>
      loadPage(folder, trash, pageParam, signal),
    getNextPageParam: (last) => nextCursor(last.files),
  });
  const isFetching = fetchStatus !== "idle";
  const indexState = useIndexQuery(
    account,
    pages?.pages[0]?.vaultId,
    keyGeneration,
  );
  const [sentinel, more] = useState<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (indexState.vaultSearch || !hasNextPage || isFetching || error)
      return undefined;
    if (all) {
      void fetchNextPage();
      return undefined;
    }
    if (!sentinel) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting))
          void fetchNextPage({ cancelRefetch: false });
      },
      { rootMargin: "600px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [
    indexState.vaultSearch,
    sentinel,
    all,
    hasNextPage,
    isFetching,
    fetchNextPage,
    error,
  ]);
  // A separate directory refresh is not a new observation of these files.
  const snapshot = useMemo(() => combine(pages?.pages), [pages]);
  return {
    directories: tree.data,
    keyChanged: () => setKeyGeneration((n) => n + 1),
    data: snapshot instanceof MetadataConflict ? undefined : snapshot,
    more,
    refreshDirectories: tree.refetch,
    syncing: hasNextPage || isFetching || tree.isFetching,
    hasNextPage: !indexState.vaultSearch && hasNextPage,
    fetchNextPage,
    account,
    ...indexState,
    isFetching,
    refetch: () => refreshLibrary(client, account),
    error:
      snapshot instanceof MetadataConflict ? snapshot : error || tree.error,
  };
}

function useIndexQuery(
  account: string,
  vaultId: string | undefined,
  keyGeneration: number,
) {
  const [target, setTarget] = useState<{
    account: string;
    vaultId: string;
    purpose: "background" | "search";
  }>();
  const changed = target && differentVault(target, account, vaultId);
  const vault = changed ? undefined : target?.vaultId;
  const query = useTraversal(account, vault, keyGeneration);
  const invalid = !!changed || query.error instanceof StoreChanged;
  useEffect(() => {
    const reset = () => setTarget(undefined);
    if (invalid) reset();
    window.addEventListener(SESSION_RESET_EVENT, reset);
    return () => window.removeEventListener(SESSION_RESET_EVENT, reset);
  }, [invalid]);
  const requestIndex = useCallback(
    (enable: boolean, purpose: "background" | "search" = "background") => {
      setTarget(enable && vaultId ? { account, vaultId, purpose } : undefined);
    },
    [account, vaultId],
  );
  const requested = !!vault && !invalid;
  return {
    requestIndex,
    requested,
    vaultSearch: requested && target?.purpose === "search",
    indexQuery: {
      data: invalid ? undefined : query.data,
      error: query.error,
      fetching: query.fetching,
      retry: query.retry,
    },
  };
}

function useTraversal(
  account: string,
  vault: string | undefined,
  keyGeneration: number,
) {
  // Unsubscribe completely when idle so no observer retains the previous
  // store's result for placeholder data.
  const client = useQueryClient();
  const queries = vault
    ? [
        queryOptions({
          queryKey: ["name-index", account, vault, keyGeneration],
          queryFn: ({ signal, queryKey }) =>
            loadIndex(vault, signal, client.getQueryData<IndexState>(queryKey)),
          gcTime: 0,
          structuralSharing: false,
          retry: false,
          refetchOnWindowFocus: false,
          refetchOnReconnect: false,
        }),
      ]
    : [];
  const [query] = useQueries({ queries });
  return {
    data: query?.data,
    error: query?.error,
    fetching: !!query && query.fetchStatus !== "idle",
    retry: () => query?.refetch(),
  };
}

async function refreshLibrary(
  client: ReturnType<typeof useQueryClient>,
  account: string,
) {
  const queryKey = ["library", account];
  const index = { queryKey: ["name-index", account] };
  // Cancel even an initial walk started before this mutation. Only the
  // current directory and visible pages gate completion of the operation.
  await Promise.all([
    client.cancelQueries({ queryKey }),
    client.cancelQueries(index),
  ]);
  void client.invalidateQueries(index);
  client.removeQueries({
    queryKey,
    predicate: (q) => q.getObserversCount() === 0,
  });
  await client.invalidateQueries({ queryKey });
}
function differentVault(
  target: { account: string; vaultId: string },
  account: string,
  vaultId: string | undefined,
) {
  return (
    target.account !== account || (!!vaultId && target.vaultId !== vaultId)
  );
}
