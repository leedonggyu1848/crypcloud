import { ChevronLeft, ChevronRight } from "lucide-react";

export function Pagination({
  page,
  count,
  change,
}: {
  page: number;
  count?: number;
  change: (page: number) => void;
}) {
  if (!page && count !== 25) return null;
  function turn(button: HTMLButtonElement, next: number) {
    const section = button.closest("section");
    change(next);
    section?.querySelector("h2")?.focus();
    section?.scrollIntoView({ block: "start" });
  }
  return (
    <nav className="tools pagination" aria-label="페이지 이동">
      <button
        title="이전"
        disabled={!page}
        onClick={(e) => turn(e.currentTarget, page - 1)}
      >
        <ChevronLeft />
      </button>
      <span aria-live="polite">{page + 1}페이지</span>
      <button
        title="다음"
        disabled={count !== 25}
        onClick={(e) => turn(e.currentTarget, page + 1)}
      >
        <ChevronRight />
      </button>
    </nav>
  );
}
