import { useLayoutEffect, useRef, useState } from "react";

// Keep the page scrollbar and native grid layout. Measure the first rendered
// row so responsive column counts, gaps and multi-select controls stay aligned.
export function useWindowedRows(
  count: number,
  grid: boolean,
  compact: boolean,
) {
  const ref = useRef<HTMLElement>(null);
  const [range, setRange] = useState({ start: 0, end: 60, top: 0, bottom: 0 });
  useLayoutEffect(() => {
    const section = ref.current!;
    let raf = 0;
    const measure = () => {
      const layout = rowLayout(section);
      if (!layout) return;
      const { columns, pitch } = layout;
      const rows = Math.ceil(count / columns);
      const offset = -layout.top;
      const first = Math.max(
        0,
        Math.min(rows - 1, Math.floor(offset / pitch) - 4),
      );
      const last = Math.min(
        rows,
        Math.max(first + 1, Math.ceil((offset + innerHeight) / pitch) + 4),
      );
      const start = first * columns,
        end = last * columns,
        top = first * pitch,
        bottom = (rows - last) * pitch;
      setRange((old) =>
        old.start === start &&
        old.end === end &&
        old.top === top &&
        old.bottom === bottom
          ? old
          : { start, end, top, bottom },
      );
    };
    const schedule = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measure);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(section);
    observer.observe(document.body);
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    measure();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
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
