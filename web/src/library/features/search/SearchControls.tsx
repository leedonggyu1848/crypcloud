import { useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { emptyFilters, criteria, type Filters } from "./search";
import type { Listing } from "../../useListing";
import type { Sort } from "./sort";
type SearchProps = Pick<Listing, "trash" | "index"> &
  Pick<Listing["library"], "requestIndex" | "indexQuery" | "vaultSearch"> & {
    sort: Sort;
    setSort: (next: Sort) => void;
    filters: Filters;
    setFilters: (next: Filters) => void;
    filtered: boolean;
    clearSelection: () => void;
    busy: boolean;
    loaded: boolean;
  };

export function SearchControls({
  sort,
  setSort,
  trash,
  vaultSearch,
  requestIndex,
  loaded,
  index,
  indexQuery,
  filters,
  setFilters,
  filtered,
  clearSelection,
  busy,
}: SearchProps) {
  const [expanded, expand] = useState(false);
  return (
    <>
      <div className="search-controls flex">
        {!trash && (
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
        )}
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
          onClick={() => setSort({ ...sort, ascending: !sort.ascending })}
        >
          {sort.ascending ? "오름차순 ↑" : "내림차순 ↓"}
        </button>
        {sort.field === "name" && (
          <small>잠긴 이름은 마지막에 ID순으로 표시합니다.</small>
        )}
        <button aria-expanded={expanded} onClick={() => expand(!expanded)}>
          <SlidersHorizontal />
          파일 필터{filtered && " 적용 중"}
        </button>
        {filtered && (
          <button onClick={() => setFilters(emptyFilters)}>필터 초기화</button>
        )}
        {vaultSearch && <IndexStatus index={index} indexQuery={indexQuery} />}
      </div>
      {expanded && <SearchFields filters={filters} setFilters={setFilters} />}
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
}: Pick<SearchProps, "filters" | "setFilters">) {
  function filterField(key: keyof Filters) {
    return {
      value: filters[key],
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
