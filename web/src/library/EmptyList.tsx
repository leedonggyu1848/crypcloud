import { SearchX, Trash2 } from "lucide-react";
import type { listProps } from "./viewProps";
import { allFiles } from "./sections";

type ListState = ReturnType<typeof listProps>;

function emptyContent({
  search,
  filtered,
  trash,
  vaultSearch,
  filter,
}: ListState) {
  if (search.trim()) return { Icon: SearchX, message: "검색 결과가 없습니다." };
  if (filtered)
    return { Icon: SearchX, message: "필터 조건에 맞는 파일이 없습니다." };
  if (trash) return { Icon: Trash2, message: "휴지통이 비어 있습니다." };
  return {
    Icon: filter.icon,
    message: "표시할 파일이 없습니다.",
    hint:
      !vaultSearch && filter.id === allFiles.id
        ? "업로드 버튼으로 파일이나 폴더를 추가하세요."
        : undefined,
  };
}

export function EmptyList({ state }: { state: ListState }) {
  const status = state.vaultSearch ? state.index.status : "idle";
  if (state.error || state.warning || status === "error") return null;
  if (!state.data || state.sorting || state.hasNextPage || status === "syncing")
    return <output className="empty block">불러오는 중…</output>;
  const { Icon, message, hint } = emptyContent(state);
  return (
    <div className="empty" aria-live="polite">
      <Icon />
      <p>{message}</p>
      {hint && <p>{hint}</p>}
    </div>
  );
}
