import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import { autoScrollStep } from "./autoScrollStep";
import { overlappingIndices, type Box } from "./boxSelection";
import { fileKey, folderKey } from "./selection";
import { rowLayout } from "./useWindowedRows";
import type { listProps } from "./viewProps";

type State = ReturnType<typeof listProps>;
type Drag = {
  id: number;
  list: HTMLElement;
  startX: number;
  startY: number;
  x: number;
  y: number;
  base?: ReadonlySet<string>;
  entering: boolean;
  active: boolean;
};

function blocked(state: State) {
  return (
    state.busy ||
    !!state.panel ||
    !state.data ||
    !!state.warning ||
    !!state.error
  );
}

function available(state: State) {
  return (
    !blocked(state) &&
    !state.displayOnly &&
    (state.items.some((file) => !state.needsKey(file)) ||
      (state.trash &&
        state.dirs.some((dir) => !dir.sealedName || state.opened)))
  );
}

function hits(section: Element | null, box: Box, count: number) {
  const layout = section instanceof HTMLElement && rowLayout(section);
  return layout ? overlappingIndices(box, layout, count) : [];
}

function sameKeys(previous: ReadonlySet<string>, next: ReadonlySet<string>) {
  if (previous.size !== next.size) return false;
  for (const key of next) if (!previous.has(key)) return false;
  return true;
}

function updateSelection(state: State, drag: Drag) {
  const bounds = drag.list.getBoundingClientRect();
  const x = Math.max(0, Math.min(bounds.width, drag.x - bounds.left));
  const y = Math.max(0, Math.min(bounds.height, drag.y - bounds.top));
  const box = {
    left: Math.min(drag.startX, x),
    top: Math.min(drag.startY, y),
    width: Math.abs(drag.startX - x),
    height: Math.abs(drag.startY - y),
  };
  const screen = {
    ...box,
    left: bounds.left + box.left,
    top: bounds.top + box.top,
  };
  const selected = new Set(drag.base);
  const files = drag.list.querySelector(".rows, .cards");
  for (const i of hits(files, screen, state.items.length)) {
    const file = state.items[i]!;
    if (!state.needsKey(file)) selected.add(fileKey(file));
  }
  if (state.trash) {
    const folders = drag.list.querySelector(".dirs");
    for (const i of hits(folders, screen, state.dirs.length)) {
      const dir = state.dirs[i]!;
      if (!dir.sealedName || state.opened) selected.add(folderKey(dir));
    }
  }
  if (!state.multi) state.toggle(true);
  if (!sameKeys(state.selected, selected)) state.mark(selected);
  return { style: box, entering: drag.entering };
}

function begin(event: PointerEvent<HTMLElement>, state: State) {
  if (
    event.pointerType !== "mouse" ||
    event.button !== 0 ||
    !(event.target instanceof Element) ||
    !event.currentTarget.contains(event.target) ||
    event.target.closest("[data-drag-file],[data-drop-folder],button,input") ||
    !available(state)
  )
    return undefined;
  const list = event.currentTarget;
  const bounds = list.getBoundingClientRect();
  event.preventDefault();
  list.setPointerCapture(event.pointerId);
  return {
    list,
    id: event.pointerId,
    startX: event.clientX - bounds.left,
    startY: event.clientY - bounds.top,
    x: event.clientX,
    y: event.clientY,
    active: false,
    entering: !state.multi,
    base:
      event.ctrlKey || event.metaKey || event.shiftKey
        ? state.selected
        : undefined,
  };
}

export function useBoxSelection(state: State) {
  const current = useRef<Drag | undefined>(undefined);
  const [box, draw] = useState<{ style: Box; entering: boolean }>();
  const active = !!box;
  const stop = useCallback(() => {
    current.current = undefined;
    draw(undefined);
  }, []);
  const refresh = useEffectEvent(() => {
    const drag = current.current;
    if (drag?.active) draw(updateSelection(state, drag));
  });
  useEffect(() => {
    if (!active) return undefined;
    let frame = 0;
    const tick = () => {
      const drag = current.current;
      if (!drag) return;
      const step = autoScrollStep(
        Math.max(0, Math.min(innerHeight, drag.y)),
        innerHeight,
      );
      if (step) window.scrollBy(0, step);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    window.addEventListener("scroll", refresh);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", refresh);
    };
  }, [active]);
  const disabled = blocked(state);
  useEffect(() => {
    if (disabled) return undefined;
    window.addEventListener("blur", stop);
    window.addEventListener("popstate", stop);
    return () => {
      window.removeEventListener("blur", stop);
      window.removeEventListener("popstate", stop);
      stop();
    };
  }, [stop, disabled]);
  function move(event: PointerEvent<HTMLElement>) {
    const drag = current.current;
    if (!drag || drag.id !== event.pointerId) return;
    if (
      !drag.active &&
      Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5
    )
      return;
    drag.active = true;
    drag.x = event.clientX;
    drag.y = event.clientY;
    draw(updateSelection(state, drag));
  }
  return {
    box,
    handlers: {
      onPointerDownCapture(event: PointerEvent<HTMLElement>) {
        current.current ??= begin(event, state);
      },
      onPointerMoveCapture: move,
      onPointerUpCapture(event: PointerEvent<HTMLElement>) {
        if (current.current?.id !== event.pointerId) return;
        move(event);
        stop();
      },
      onLostPointerCapture(event: PointerEvent<HTMLElement>) {
        if (current.current?.id === event.pointerId) stop();
      },
    },
  };
}
