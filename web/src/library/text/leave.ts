import { SESSION_RESET_EVENT } from "../../shared/sessionEvents";
import { confirmAction } from "../../shared/decisionStore";
import { useLayoutEffect, useRef } from "react";

export function mayLeave() {
  const decision: { dirty?: boolean } = {};
  if (
    !window.dispatchEvent(
      new CustomEvent("workspace-leave", {
        cancelable: true,
        detail: decision,
      }),
    )
  )
    return false;
  return decision.dirty
    ? confirmAction("저장하지 않은 변경 사항을 버릴까요?")
    : true;
}

export function guardLeave<Args extends unknown[]>(
  action: (...args: Args) => void,
) {
  return (...args: Args) => {
    const decision = mayLeave();
    if (decision === true) action(...args);
    else if (decision)
      void decision.then((allowed) => {
        if (allowed) action(...args);
        return undefined;
      });
  };
}

export function useDirtyGuard(dirty: boolean) {
  const released = useRef(false);
  useLayoutEffect(() => {
    if (!dirty) return undefined;
    released.current = false;
    const guard = (event: Event) => {
      if (released.current || event.defaultPrevented) return;
      if (event instanceof CustomEvent && event.detail)
        event.detail.dirty = true;
      else event.preventDefault();
    };
    const warn = (event: BeforeUnloadEvent) => {
      if (!released.current) event.preventDefault();
    };
    const release = () => {
      released.current = true;
    };
    window.addEventListener("workspace-leave", guard);
    window.addEventListener("beforeunload", warn);
    window.addEventListener(SESSION_RESET_EVENT, release);
    return () => {
      window.removeEventListener("workspace-leave", guard);
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener(SESSION_RESET_EVENT, release);
    };
  }, [dirty]);
  return () => {
    released.current = true;
  };
}
