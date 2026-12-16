import { useMemo, useState, useRef, useEffect } from "react";
import { Search, X } from "lucide-react";
import { isEditableTarget } from "../../menuContract";
import { useBrowse, type Listing, type ListingRequest } from "../../useListing";
import { sortFiles, type Sort } from "./sort";
import { compileFilters, emptyFilters } from "./search";
import { SearchControls } from "./SearchControls";
import type { Panel } from "../../library";

function isSearchShortcut(event: KeyboardEvent) {
  return (
    event.key === "/" &&
    !event.defaultPrevented &&
    !event.isComposing &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !isEditableTarget(event.target)
  );
}

function useShortcut(panel?: Panel) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const focus = (event: KeyboardEvent) => {
      if (
        panel ||
        !isSearchShortcut(event) ||
        input.current?.closest('[hidden], [inert], [aria-hidden="true"]')
      )
        return;
      event.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", focus);
    return () => window.removeEventListener("keydown", focus);
  }, [panel]);
  return input;
}

export default function useSearch(request: ListingRequest): Listing {
  const input = useShortcut(request.panel);
  const [search, query] = useState("");
  const [filters, setFilters] = useState(emptyFilters);
  const [sort, setSort] = useState<Sort>({
    field: "modified",
    ascending: false,
  });
  const custom = sort.field !== "modified" || sort.ascending;
  const { matches, problem } = useMemo(
    () => compileFilters(filters),
    [filters],
  );
  const filtered = !!matches;

  const { names, ...entries } = useBrowse(
    request,
    search,
    custom || filtered || !!search.trim(),
    sort.field === "name" && !sort.ascending,
  );
  const { library, trash, index } = entries;
  const { vaultSearch, hasNextPage, requestIndex, indexQuery, data } = library;
  const sorting = custom && hasNextPage;
  const items = useVisibleItems({
    items: entries.items,
    names,
    sort,
    matches,
    custom,
    sorting,
    vaultSearch,
  });
  return {
    ...entries,
    items,
    dirs: filtered ? [] : entries.dirs,
    sorting,
    filtered,
    search,
    query,
    resetFilters: () => setFilters(emptyFilters),
    input: searchBox(input, search, query, trash, vaultSearch),
    controls: (busy) => (
      <SearchControls
        {...{
          sort,
          setSort,
          trash,
          vaultSearch,
          requestIndex,
          loaded: !!data,
          index,
          indexQuery,
          filters,
          setFilters,
          filtered,
          problem,
          clearSelection: request.clearSelection,
          busy,
        }}
      />
    ),
  };
}
function searchBox(
  input: React.RefObject<HTMLInputElement | null>,
  search: string,
  query: (value: string) => void,
  trash: boolean,
  vaultSearch: boolean,
) {
  const label = trash
    ? "휴지통 검색"
    : vaultSearch
      ? "전체 저장소 검색"
      : "현재 폴더 검색";
  return (
    <search className="search flex">
      <Search />
      <input
        ref={input}
        value={search}
        onChange={(e) => query(e.target.value)}
        aria-label={label}
        placeholder={label}
        aria-keyshortcuts="/"
        enterKeyHint="search"
        onKeyDown={(event) => {
          if (
            event.key === "Escape" &&
            !event.nativeEvent.isComposing &&
            search
          ) {
            event.preventDefault();
            query("");
          }
        }}
      />
      {search ? (
        <button
          title="검색어 지우기"
          onClick={() => {
            query("");
            input.current?.focus();
          }}
        >
          <X />
        </button>
      ) : (
        <kbd aria-hidden="true">/</kbd>
      )}
    </search>
  );
}

function useVisibleItems({
  items,
  names,
  sort,
  matches,
  custom,
  sorting,
  vaultSearch,
}: {
  items: Listing["items"];
  names: Record<string, string>;
  sort: Sort;
  matches: ReturnType<typeof compileFilters>["matches"];
  custom: boolean;
  sorting: boolean;
  vaultSearch: boolean;
}) {
  return useMemo(() => {
    if (sorting) return [];
    const visible = matches ? items.filter(matches) : items;
    // The vault index owns its decrypted names independently of the folder.
    if (vaultSearch && sort.field === "name") return visible;
    // Local pages already follow the default server cursor order.
    return custom || vaultSearch ? sortFiles(visible, sort, names) : visible;
  }, [items, matches, sorting, custom, vaultSearch, sort, names]);
}
