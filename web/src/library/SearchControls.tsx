import { useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { emptyFilters, type Filters } from "./search";
import type { WorkspaceState } from "./useWorkspace";

export function SearchControls({
  sort,
  setSort,
  trash,
  vaultSearch,
  requestIndex,
  data,
  index,
  indexQuery,
  filters,
  setFilters,
  filtered,
  mark,
  busy,
}: WorkspaceState) {
  const [expanded, expand] = useState(false);
  function filterField(key: keyof Filters) {
    return {
      value: filters[key],
      onChange: (
        event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
      ) => setFilters({ ...filters, [key]: event.target.value }),
    };
  }
  return (
    <>
      <div className="search-controls flex">
        {!trash && (
          <select
            aria-label="검색 범위"
            disabled={busy || (!data && !vaultSearch)}
            value={vaultSearch ? "vault" : "folder"}
            onChange={(e) => {
              mark(new Set());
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
          <small>
            잠기거나 인증에 실패한 이름은 마지막에 ID순으로 표시합니다.
          </small>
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
      {expanded && (
        <div className="search-fields">
          <label>
            유형
            <select {...filterField("kind")}>
              <option value="">전체</option>
              <option value="1">동영상</option>
              <option value="2">이미지</option>
              <option value="3">문서 및 기타</option>
            </select>
          </label>
          <label>
            보호
            <select {...filterField("mode")}>
              <option value="">전체</option>
              <option value="ENCRYPTED">암호화</option>
              <option value="PLAIN">일반</option>
            </select>
          </label>
          <label>
            최소 크기 (B)
            <input type="number" min="0" {...filterField("min")} />
          </label>
          <label>
            최대 크기 (B)
            <input type="number" min="0" {...filterField("max")} />
          </label>
          <label>
            수정 시작일
            <input type="date" {...filterField("since")} />
          </label>
          <label>
            수정 종료일
            <input type="date" {...filterField("until")} />
          </label>
        </div>
      )}
    </>
  );
}

function IndexStatus({
  index,
  indexQuery,
}: Pick<WorkspaceState, "index" | "indexQuery">) {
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
