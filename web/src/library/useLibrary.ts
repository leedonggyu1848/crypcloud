import { useEffect, useMemo, useRef, useState } from "react";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { directorySchema, type Item } from "../api/schemas";
import { activeAccount } from "../api/http";
import { loadIndex, loadPage, nextCursor } from "./pages";
import { directories } from "../api/generated/client";

export function useLibrary(folder: string, trash: boolean, all: boolean) {
  const client = useQueryClient();
  const account = activeAccount();
  const [target, setTarget] = useState<{ account: string; vaultId: string }>();
  const vault = target?.account === account ? target.vaultId : undefined;
  useEffect(() => {
    const reset = () => setTarget(undefined);
    if (target && !vault) reset();
    window.addEventListener("session-reset", reset);
    return () => window.removeEventListener("session-reset", reset);
  }, [target, vault]);
  const tree = useQuery({
    queryKey: ["library", account, "directories"],
    enabled: !vault,
    queryFn: async ({ signal }) =>
      directorySchema.parse(await directories({ signal })),
  });
  const {
    data: pages,
    fetchNextPage,
    hasNextPage,
    isFetching,
    error,
  } = useInfiniteQuery({
    queryKey: vault
      ? ["library", account, "index", vault]
      : ["library", account, "files", folder, trash],
    gcTime: vault ? 0 : undefined,
    initialPageParam: undefined as Pick<Item, "modified" | "id"> | undefined,
    queryFn: ({ pageParam, signal }) =>
      vault
        ? loadIndex(vault, signal)
        : loadPage(folder, trash, pageParam, signal),
    getNextPageParam: (last) => (vault ? undefined : nextCursor(last.files)),
  });
  const more = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!hasNextPage || isFetching || error) return undefined;
    if (all) {
      void fetchNextPage();
      return undefined;
    }
    if (!more.current) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting))
          void fetchNextPage({ cancelRefetch: false });
      },
      { rootMargin: "600px" },
    );
    observer.observe(more.current);
    return () => observer.disconnect();
  }, [all, hasNextPage, isFetching, fetchNextPage, error]);
  const data = useMemo(() => {
    const head = pages?.pages[0];
    if (vault) return head;
    if (!head || !tree.data) return undefined;
    const files = new Map<string, Item>();
    for (const page of pages.pages) {
      if (page.vaultId !== head.vaultId) return undefined;
      for (const item of page.files) files.set(item.id, item);
    }
    return { ...head, folders: tree.data, files: [...files.values()] };
  }, [pages, tree.data, vault]);
  return {
    data,
    more,
    hasNextPage,
    fetchNextPage,
    account,
    requested: !!vault,
    requestIndex: (enable: boolean) =>
      setTarget(
        enable && data ? { account, vaultId: data.vaultId } : undefined,
      ),
    isFetching,
    error: error || (!vault && tree.error),
    refetch: async () => {
      const queryKey = ["library", account];
      await client.cancelQueries({ queryKey });
      client.removeQueries({
        queryKey,
        predicate: (q) => q.getObserversCount() === 0,
      });
      await client.invalidateQueries({ queryKey });
    },
  };
}
