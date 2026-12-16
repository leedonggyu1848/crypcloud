import { useCallback, useEffect, useId, useRef, useState } from "react";

export function useDisclosure() {
  const [expanded, expand] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const collapse = useCallback(() => {
    expand(false);
    trigger.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!expanded) return undefined;
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented)
        return;
      if (
        event.target === trigger.current ||
        (event.target instanceof Node &&
          document.getElementById(panelId)?.contains(event.target))
      ) {
        event.preventDefault();
        collapse();
      }
    }
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [expanded, panelId, collapse]);
  return {
    panelId,
    expanded,
    collapse,
    open: () => expand(true),
    toggle: {
      ref: trigger,
      "aria-expanded": expanded,
      "aria-controls": expanded ? panelId : undefined,
      onClick: () => expand(!expanded),
    },
  };
}
