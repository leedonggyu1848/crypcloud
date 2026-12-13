import { useEffect, useMemo, useRef } from "react";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { directorySchema, snapshotSchema, type Item } from "../api/schemas";
import { browse, directories } from "../api/generated/client";

export function useLibrary(folder: string, trash: boolean, all: boolean) {
  const client = useQueryClient();
  const tree = useQuery({
    queryKey: ["library", "directories"],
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
    queryKey: ["library", "files", folder, trash],
    initialPageParam: undefined as Pick<Item, "modified" | "id"> | undefined,
    queryFn: async ({ pageParam, signal }) =>
      snapshotSchema.parse(
        await browse(
          {
            folder: folder || undefined,
            trash,
            before: pageParam?.modified,
            after: pageParam?.id,
          },
          { signal },
        ),
      ),
    getNextPageParam: (last) =>
      last.files.length === 200 ? last.files.at(-1) : undefined,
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
    for (const page of pages.pages)
      for (const item of page.files) files.set(item.id, item);
    return { ...head, folders: tree.data, files: [...files.values()] };
  }, [pages, tree.data]);
  return {
    data,
    more,
    hasNextPage,
    fetchNextPage,
    error: error || tree.error,
    refetch: () => client.invalidateQueries({ queryKey: ["library"] }),
  };
}
