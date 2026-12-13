import { useMemo, useState } from "react";
import { folderOrder } from "../../folderNames";
import { sortFiles, type Sort } from "./sort";
import { emptyFilters, filePredicate } from "./search";
import { useLibrary } from "../../useLibrary";
import { useNameIndex } from "../../useNameIndex";
import { visibleEntries } from "../../library";
import { allFiles, trashSection, type Section } from "../../sections";
export function useSearch(
  folder: string,
  filter: Section,
  search: string,
  multi: boolean,
) {
  const [filters, setFilters] = useState(emptyFilters);
  const [sort, setSort] = useState<Sort>({
    field: "modified",
    ascending: false,
  });
  const custom = sort.field !== "modified" || sort.ascending;
  const filtered = Object.values(filters).some(Boolean);
  const library = useLibrary(
    folder,
    filter.id === trashSection.id,
    needsAllPages(custom, filtered, search, multi, filter),
  );
  const { vaultSearch } = library;
  const { index, opened, setOpened, names, failed, page, warning } =
    useNameIndex(library);
  const { checked: data, validating, displayOnly } = page;
  const descendingName = sort.field === "name" && !sort.ascending;
  const results = useIndexResults(index, vaultSearch, search, descendingName);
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

  const hasNextPage = library.hasNextPage || (validating && !vaultSearch);
  const sorting = custom && hasNextPage;
  const items = useMemo(() => {
    if (sorting) return [];
    const visible = filtered
      ? entries.items.filter(filePredicate(filters))
      : entries.items;
    // The vault index owns its decrypted names independently of the folder.
    if (vaultSearch && sort.field === "name") return visible;
    // Local pages already follow the default server cursor order.
    return custom || vaultSearch ? sortFiles(visible, sort, names) : visible;
  }, [
    entries.items,
    filtered,
    filters,
    sorting,
    custom,
    vaultSearch,
    sort,
    names,
  ]);
  return {
    sort,
    setSort,
    sorting,
    ...entries,
    library: {
      ...library,
      data,
      displayOnly,
      validating,
      hasNextPage,
      syncing: validating || library.syncing,
    },
    warning,
    index,
    opened,
    setOpened,
    items,
    dirs: filtered ? [] : dirs,
    filters,
    filtered,
    setFilters,
  };
}
function needsAllPages(
  custom: boolean,
  filtered: boolean,
  search: string,
  multi: boolean,
  filter: Section,
) {
  return (
    custom || filtered || !!search.trim() || multi || filter.id !== allFiles.id
  );
}
function useIndexResults(
  index: ReturnType<typeof useNameIndex>["index"],
  vaultSearch: boolean,
  search: string,
  descendingName: boolean,
) {
  return useMemo(() => {
    if (!vaultSearch) return undefined;
    return index.status === "complete"
      ? { ...index.search(search, descendingName), tree: index.folders }
      : { items: [], dirs: [] };
  }, [vaultSearch, index, search, descendingName]);
}
