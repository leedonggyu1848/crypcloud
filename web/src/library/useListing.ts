import { useMemo, type ReactNode } from "react";
import { useLibrary } from "./useLibrary";
import { useNameIndex } from "./useNameIndex";
import { visibleEntries, type Panel } from "./library";
import { folderOrder } from "./folderNames";
import { allFiles, trashSection, type Section } from "./sections";

export type ListingRequest = {
  folder: string;
  filter: Section;
  multi: boolean;
  panel?: Panel;
  clearSelection: () => void;
};

export function useBrowse(
  { folder, filter, multi }: ListingRequest,
  search = "",
  all = false,
  descendingName = false,
) {
  const library = useLibrary(
    folder,
    filter.id === trashSection.id,
    all || multi || filter.id !== allFiles.id,
  );
  const { vaultSearch } = library;
  const { index, keyScope, opened, setOpened, names, failed, page, warning } =
    useNameIndex(library);
  const { checked: data, validating, displayOnly } = page;
  const results = useMemo(() => {
    if (!vaultSearch) return undefined;
    return index.status === "complete"
      ? { ...index.search(search, descendingName), tree: index.folders }
      : { items: [], dirs: [] };
  }, [vaultSearch, index, search, descendingName]);
  const entries = useMemo(
    () => visibleEntries(data, folder, search, filter, names, failed, results),
    [data, folder, search, filter, names, failed, results],
  );
  const dirs = useMemo(
    () =>
      vaultSearch
        ? entries.dirs
        : entries.dirs.toSorted(folderOrder(descendingName)),
    [vaultSearch, entries.dirs, descendingName],
  );
  return {
    ...entries,
    dirs,
    library: {
      ...library,
      data,
      displayOnly,
      validating,
      hasNextPage: library.hasNextPage || (validating && !vaultSearch),
      syncing: validating || library.syncing,
    },
    warning,
    index,
    keyScope,
    opened,
    setOpened,
    names,
  };
}

export type Listing = Omit<ReturnType<typeof useBrowse>, "names"> & {
  sorting: boolean;
  filtered: boolean;
  search: string;
  query: (text: string) => void;
  resetFilters: () => void;
  input: ReactNode;
  controls: (busy: boolean) => ReactNode;
};
export function useDefaultListing(request: ListingRequest): Listing {
  const { names: _names, ...listing } = useBrowse(request);
  return {
    ...listing,
    sorting: false,
    filtered: false,
    search: "",
    query: () => {},
    resetFilters: () => {},
    input: null,
    controls: () => null,
  };
}
