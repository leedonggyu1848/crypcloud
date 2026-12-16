import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

type Layout = NonNullable<ReturnType<typeof rowLayout>>;

type GridAnchor = {
  columns: number;
  index: number;
  inset: number;
  atEnd: boolean;
};

type RowRange = {
  start: number;
  end: number;
  top: number;
  bottom: number;
  scroll?: number;
};

// Keep the first visible item at the same height when columns change.
// Remember its exact index across toggles instead of rounding down on every pass.
function gridPosition(
  previous: GridAnchor | undefined,
  layout: Layout,
  rows: number,
) {
  const { columns, pitch, top } = layout;
  if (previous && previous.columns !== columns) {
    const { index, inset, atEnd } = previous;
    const offset = atEnd
      ? rows * pitch - innerHeight
      : Math.floor(index / columns) * pitch + inset;
    const scroll = atEnd
      ? scrollY + top + rows * pitch
      : scrollY + top + offset;
    return { anchor: { ...previous, columns }, offset, scroll };
  }
  const row = Math.floor(-top / pitch);
  const index =
    previous && Math.floor(previous.index / columns) === row
      ? previous.index
      : row * columns;
  const atEnd =
    scrollY + innerHeight >= document.documentElement.scrollHeight - 1;
  return {
    anchor: { columns, index, inset: -top - row * pitch, atEnd },
    offset: -top,
  };
}

function visibleRows(rows: number, { columns, pitch }: Layout, offset: number) {
  const first = Math.max(0, Math.min(rows - 1, Math.floor(offset / pitch) - 4));
  const last = Math.min(
    rows,
    Math.max(first + 1, Math.ceil((offset + innerHeight) / pitch) + 4),
  );
  return {
    start: first * columns,
    end: last * columns,
    top: first * pitch,
    bottom: (rows - last) * pitch,
  };
}

// Keep the page scrollbar and native grid layout. Measure the first rendered
// row so responsive column counts, gaps and multi-select controls stay aligned.
export function useWindowedRows(
  count: number,
  grid: boolean,
  compact: boolean,
) {
  const ref = useRef<HTMLElement>(null);
  const anchor = useRef<GridAnchor | undefined>(undefined);
  const [range, setRange] = useState<RowRange>({
    start: 0,
    end: 60,
    top: 0,
    bottom: 0,
  });
  useLayoutEffect(() => {
    if (range.scroll !== undefined) window.scrollTo(0, range.scroll);
  }, [range]);
  useLayoutEffect(() => {
    const section = ref.current!;
    const measure = (frame = false) => {
      const layout = rowLayout(section);
      if (!layout) return;
      const rows = Math.ceil(count / layout.columns);
      const {
        anchor: nextAnchor,
        offset,
        scroll,
      } = grid && layout.top < 0
        ? gridPosition(anchor.current, layout, rows)
        : { offset: -layout.top };
      anchor.current = nextAnchor;
      const next = visibleRows(rows, layout, offset);
      if (scroll !== undefined) {
        // Commit the new padding and scroll in the same frame as the column change.
        const restore = () => setRange({ ...next, scroll });
        if (frame) flushSync(restore);
        else restore();
        return;
      }
      setRange((old) =>
        old.start === next.start &&
        old.end === next.end &&
        old.top === next.top &&
        old.bottom === next.bottom
          ? old
          : next,
      );
    };
    measure();
    return observeRows(section, grid, () => measure(true));
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Both flags change CSS measurements before ResizeObserver fires.
  }, [count, grid, compact]);
  const valid = range.start < count && range.end > 0;
  return {
    ref,
    style: valid
      ? { paddingTop: range.top, paddingBottom: range.bottom }
      : undefined,
    start: valid ? range.start : 0,
    end: valid ? range.end : 60,
  };
}

function observeRows(section: HTMLElement, grid: boolean, measure: () => void) {
  // A column can change as soon as the sidebar starts moving. ResizeObserver
  // alone would report that change one frame after we need the new padding.
  const motion = grid
    ? section
        .closest(".workspace")
        ?.getAnimations()
        .find(
          (animation) =>
            animation instanceof CSSTransition &&
            animation.transitionProperty === "grid-template-columns",
        )
    : undefined;
  let raf = 0;
  const schedule = () => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      measure();
      if (motion?.playState === "running") schedule();
    });
  };
  const observer = new ResizeObserver(schedule);
  observer.observe(section);
  observer.observe(document.body);
  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule);
  if (motion) schedule();
  return () => {
    observer.disconnect();
    cancelAnimationFrame(raf);
    window.removeEventListener("scroll", schedule);
    window.removeEventListener("resize", schedule);
  };
}

// Section bounds include the virtual padding above unmounted rows.
export function rowLayout(section: HTMLElement) {
  // The folder group uses display: contents so folders and files share a grid.
  const child = section.querySelector("[data-kind]");
  if (!child) return undefined;
  const style = getComputedStyle(section);
  const columns =
    style.display === "grid" ? style.gridTemplateColumns.split(" ").length : 1;
  const height = child.getBoundingClientRect().height;
  if (!height) return undefined;
  const pitch = height + (parseFloat(style.rowGap) || 0);
  const gap = parseFloat(style.columnGap) || 0;
  const { left, top, width } = section.getBoundingClientRect();
  return {
    left,
    top,
    columns,
    pitch,
    height,
    gap,
    width: (width - gap * (columns - 1)) / columns,
  };
}
