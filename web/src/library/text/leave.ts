import { useLayoutEffect, useRef } from "react";

export function mayLeave() {
  return window.dispatchEvent(
    new Event("workspace-leave", { cancelable: true }),
  );
}

export function useDirtyGuard(dirty: boolean) {
  const released = useRef(false);
  useLayoutEffect(() => {
    if (!dirty) return undefined;
    released.current = false;
    const guard = (event: Event) => {
      if (released.current || event.defaultPrevented) return;
      if (!window.confirm("저장하지 않은 변경 사항을 버릴까요?"))
        event.preventDefault();
      else {
        released.current = true;
        queueMicrotask(() => {
          released.current = false;
        });
      }
    };
    const warn = (event: BeforeUnloadEvent) => {
      if (!released.current) event.preventDefault();
    };
    const release = () => {
      released.current = true;
    };
    window.addEventListener("workspace-leave", guard);
    window.addEventListener("beforeunload", warn);
    window.addEventListener("session-reset", release);
    return () => {
      window.removeEventListener("workspace-leave", guard);
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("session-reset", release);
    };
  }, [dirty]);
  return () => {
    released.current = true;
  };
}
