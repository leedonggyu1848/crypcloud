import { useLayoutEffect, useRef, useState } from "react";

// Keep the page scrollbar and native grid layout. Measure the first rendered
// row so responsive column counts, gaps and multi-select controls stay aligned.
export function useWindowedRows<T>(values: T[]) {
  const ref = useRef<HTMLElement>(null);
  const [range, setRange] = useState({ start: 0, end: 60, top: 0, bottom: 0 });
  useLayoutEffect(() => {
    const section = ref.current!;
    let raf = 0;
    const measure = () => {
      const child = section.firstElementChild;
      if (!child) return;
      const style = getComputedStyle(section);
      const columns =
        style.display === "grid"
          ? style.gridTemplateColumns.split(" ").length
          : 1;
      const pitch =
        child.getBoundingClientRect().height + (parseFloat(style.rowGap) || 0);
      if (!pitch) return;
      const rows = Math.ceil(values.length / columns);
      const offset = -section.getBoundingClientRect().top;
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
  }, [values]);
  const valid = range.start < values.length && range.end > 0;
  return {
    ref,
    style: valid
      ? { paddingTop: range.top, paddingBottom: range.bottom }
      : undefined,
    visible: valid ? values.slice(range.start, range.end) : values.slice(0, 60),
  };
}
