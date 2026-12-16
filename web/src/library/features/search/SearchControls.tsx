import { useDisclosure } from "../../useDisclosure";
import { ArrowDown, ArrowUp, SlidersHorizontal } from "lucide-react";
import {
  emptyFilters,
  criteria,
  type filterProblem,
  type Filters,
} from "./search";
import type { Listing } from "../../useListing";
import type { Sort } from "./sort";
type SearchProps = Pick<Listing, "trash" | "index"> &
  Pick<Listing["library"], "requestIndex" | "indexQuery" | "vaultSearch"> & {
    sort: Sort;
    setSort: (next: Sort) => void;
    filters: Filters;
    setFilters: (next: Filters) => void;
    filtered: boolean;
    problem: ReturnType<typeof filterProblem>;
    clearSelection: () => void;
    busy: boolean;
    loaded: boolean;
  };

export function SearchControls(props: SearchProps) {
  const {
    sort,
    vaultSearch,
    index,
    indexQuery,
    filters,
    filtered,
    problem,
    setFilters,
  } = props;
  const { panelId, expanded, toggle } = useDisclosure();
  const hasInput = Object.values(filters).some(Boolean);
  const applied =
    filtered || vaultSearch || sort.ascending || sort.field !== "modified";
  return (
    <>
      <button
        {...toggle}
        title="정렬 및 필터"
        aria-label="정렬 및 필터"
        aria-describedby={applied ? "applied-search" : undefined}
        data-applied={applied}
        className="filter-toggle"
      >
        <SlidersHorizontal />
        <span>정렬 및 필터</span>
      </button>
      {applied && (
        <span className="sr-only" id="applied-search">
          검색 범위, 정렬 또는 필터 적용 중
        </span>
      )}
      {expanded && (
        <section className="search-options" id={panelId} aria-label="검색 옵션">
          <div className="search-controls flex">
            <Scope {...props} />
            <SortControls sort={sort} setSort={props.setSort} />
            {hasInput && (
              <button onClick={() => setFilters(emptyFilters)}>
                필터 초기화
              </button>
            )}
          </div>
          <SearchFields
            filters={filters}
            setFilters={setFilters}
            problem={problem}
          />
        </section>
      )}
      {problem && (
        <p className="filter-error" role="alert" id="filter-error">
          {problem.message}
        </p>
      )}
      {vaultSearch && (
        <div className="index-status flex">
          <IndexStatus index={index} indexQuery={indexQuery} />
        </div>
      )}
    </>
  );
}

function Scope({
  trash,
  vaultSearch,
  requestIndex,
  loaded,
  clearSelection,
  busy,
}: SearchProps) {
  if (trash) return null;
  return (
    <select
      aria-label="검색 범위"
      disabled={scopeDisabled(busy, loaded, vaultSearch)}
      value={vaultSearch ? "vault" : "folder"}
      onChange={(e) => {
        clearSelection();
        requestIndex(e.target.value === "vault", "search");
      }}
    >
      <option value="folder">현재 폴더</option>
      <option value="vault">전체 저장소</option>
    </select>
  );
}

function SortControls({
  sort,
  setSort,
}: Pick<SearchProps, "sort" | "setSort">) {
  const direction = sort.ascending ? "오름차순" : "내림차순";
  return (
    <>
      <select
        aria-label="정렬 기준"
        value={sort.field}
        onChange={(event) => {
          const field = event.target.value;
          if (field === "name" || field === "size" || field === "modified")
            setSort({ ...sort, field });
        }}
      >
        <option value="modified">수정일</option>
        <option value="name">파일명</option>
        <option value="size">크기</option>
      </select>
      <button
        className="sort-order"
        aria-label={direction}
        title={sort.ascending ? "내림차순으로 전환" : "오름차순으로 전환"}
        onClick={() => setSort({ ...sort, ascending: !sort.ascending })}
      >
        {sort.ascending ? <ArrowUp /> : <ArrowDown />}
      </button>
    </>
  );
}

function scopeDisabled(busy: boolean, loaded: boolean, vaultSearch: boolean) {
  return busy || (!loaded && !vaultSearch);
}
function IndexStatus({
  index,
  indexQuery,
}: Pick<SearchProps, "index" | "indexQuery">) {
  if (index.status === "idle") return null;
  if (index.status === "syncing")
    return <output>전체 저장소 검색 준비 중…</output>;
  if (index.status === "complete") {
    if (index.refreshing) return <output>검색 결과 업데이트 중…</output>;
    if (!index.refreshError) return null;
  }
  return (
    <>
      <span role="alert">
        {index.status === "error"
          ? "전체 저장소 검색을 준비하지 못했습니다."
          : "업데이트에 실패해 이전 검색 결과를 표시합니다."}
      </span>
      <button onClick={() => void indexQuery.retry()}>다시 시도</button>
    </>
  );
}
function SearchFields({
  filters,
  setFilters,
  problem,
}: Pick<SearchProps, "filters" | "setFilters" | "problem">) {
  function filterField(key: keyof Filters) {
    const invalid = problem?.fields.includes(key);
    return {
      value: filters[key],
      "aria-invalid": invalid || undefined,
      "aria-describedby": invalid ? "filter-error" : undefined,
      onChange: (
        event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
      ) => setFilters({ ...filters, [key]: event.target.value }),
    };
  }
  return (
    <div className="search-fields">
      {criteria.map(({ id, label, input }) => (
        <label key={id}>
          {label}
          {typeof input === "string" ? (
            <input
              type={input}
              min={input === "number" ? "0" : undefined}
              {...filterField(id)}
            />
          ) : (
            <select {...filterField(id)}>
              <option value="">전체</option>
              {input.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          )}
        </label>
      ))}
    </div>
  );
}
