import { activeAccount } from "../api/http";
import { useEffect, useMemo, useRef } from "react";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { directorySchema, type Item } from "../api/schemas";
import { loadIndex, loadPage, nextCursor } from "./pages";
import { directories } from "../api/generated/client";

export function useLibrary(
  folder: string,
  trash: boolean | undefined,
  all: boolean,
) {
  const client = useQueryClient();
  const tree = useQuery({
    queryKey: ["library", activeAccount(), "directories"],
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
    queryKey: ["library", activeAccount(), "files", folder, trash],
    initialPageParam: undefined as Pick<Item, "modified" | "id"> | undefined,
    queryFn: ({ pageParam, signal }) =>
      trash === undefined
        ? loadIndex(signal)
        : loadPage(folder, trash, pageParam, signal),
    getNextPageParam: (last) =>
      trash === undefined ? undefined : nextCursor(last.files),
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
    if (!head || !tree.data) return undefined;
    const files = new Map<string, Item>();
    for (const page of pages.pages) {
      if (page.vaultId !== head.vaultId) return undefined;
      for (const item of page.files) files.set(item.id, item);
    }
    return {
      ...head,
      folders: [...new Map(tree.data.map((f) => [f.id, f])).values()],
      files: [...files.values()],
    };
  }, [pages, tree.data]);
  return {
    data,
    more,
    isFetching: isFetching || tree.isFetching,
    hasNextPage,
    fetchNextPage,
    error: error || tree.error,
    refetch: () => {
      client.removeQueries({ queryKey: ["library"], type: "inactive" });
      return client.invalidateQueries({ queryKey: ["library"] });
    },
  };
}
