import { useEffect } from "react";
import { autoScrollStep } from "../../autoScrollStep";

export function useAutoScroll(active: boolean) {
  useEffect(() => {
    if (!active) return undefined;
    let step = 0;

    let frame = 0;
    const tick = () => {
      if (!step) {
        frame = 0;
        return;
      }
      window.scrollBy(0, step);
      frame = requestAnimationFrame(tick);
    };
    const onDragOver = (event: globalThis.DragEvent) => {
      step = autoScrollStep(event.clientY, window.innerHeight);
      if (step && !frame) frame = requestAnimationFrame(tick);
    };
    const leave = (event: globalThis.DragEvent) => {
      if (!event.relatedTarget) step = 0;
    };
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", onDragOver, { capture: true });
    return () => {
      step = 0;
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", onDragOver, { capture: true });
    };
  }, [active]);
}
