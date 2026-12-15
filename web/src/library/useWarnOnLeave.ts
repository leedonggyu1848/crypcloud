import { useLayoutEffect } from "react";

let activeGuards = 0;

function warn(event: BeforeUnloadEvent) {
  event.preventDefault();
}

export function useWarnOnLeave(active: boolean) {
  useLayoutEffect(() => {
    if (!active) return undefined;
    activeGuards++;
    if (activeGuards === 1) window.addEventListener("beforeunload", warn);
    return () => {
      activeGuards--;
      if (activeGuards === 0) window.removeEventListener("beforeunload", warn);
    };
  }, [active]);
}
