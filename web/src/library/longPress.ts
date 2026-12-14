import {
  useEffect,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { isEditableTarget } from "./contextMenu";

export const LONG_PRESS_MS = 500;
export const MOVE_TOLERANCE_PX = 10;
const SUPPRESS_CLICK_MS = 500;

export type Point = { x: number; y: number };

export function exceededTouchMove(
  start: Point,
  current: Point,
  tolerance = MOVE_TOLERANCE_PX,
) {
  return Math.hypot(current.x - start.x, current.y - start.y) > tolerance;
}

export function createLongPressController<T>(
  onTrigger: (payload: T, point: Point) => void,
  delay = LONG_PRESS_MS,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active: { pointerId: number; start: Point; payload: T } | undefined;
  let held: number | undefined;
  let suppressUntil = 0;

  function cancel() {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    active = undefined;
  }

  function clearSuppression() {
    held = undefined;
    suppressUntil = 0;
  }

  function start(pointerId: number, point: Point, payload: T) {
    cancel();
    clearSuppression();
    active = { pointerId, start: point, payload };
    timer = setTimeout(() => {
      const current = active;
      cancel();
      if (!current) return;
      held = current.pointerId;
      onTrigger(current.payload, current.start);
    }, delay);
  }

  function move(pointerId: number, point: Point) {
    if (!active || active.pointerId !== pointerId) return;
    if (exceededTouchMove(active.start, point)) cancel();
  }

  function end(pointerId: number) {
    if (active?.pointerId === pointerId) cancel();
    if (held === pointerId) {
      held = undefined;
      suppressUntil = Date.now() + SUPPRESS_CLICK_MS;
    }
  }

  function consumeSuppressedClick() {
    if (!recentlyTriggered()) return false;
    clearSuppression();
    return true;
  }

  function recentlyTriggered() {
    return held !== undefined || Date.now() < suppressUntil;
  }

  return {
    start,
    move,
    end,
    cancel,
    update(trigger: typeof onTrigger) {
      onTrigger = trigger;
    },
    clearSuppression,
    consumeSuppressedClick,
    recentlyTriggered,
  };
}

export function useLongPress<T>(onTrigger: (payload: T, point: Point) => void) {
  const [controller] = useState(() => createLongPressController(onTrigger));
  useEffect(() => {
    controller.update(onTrigger);
  }, [controller, onTrigger]);

  useEffect(() => {
    const cancel = () => controller.cancel();
    window.addEventListener("scroll", cancel, { capture: true, passive: true });
    return () => {
      window.removeEventListener("scroll", cancel, true);
      controller.cancel();
    };
  }, [controller]);

  function bind(payload: T) {
    return {
      onPointerDown(event: ReactPointerEvent) {
        if (
          !(event.target instanceof Node) ||
          !event.currentTarget.contains(event.target)
        )
          return;
        if (!event.isPrimary) return;
        if (event.pointerType !== "touch") {
          controller.clearSuppression();
          return;
        }
        if (isEditableTarget(event.target)) return;
        event.stopPropagation();
        controller.start(
          event.pointerId,
          { x: event.clientX, y: event.clientY },
          payload,
        );
      },
      onPointerMove(event: ReactPointerEvent) {
        if (event.pointerType !== "touch") return;
        controller.move(event.pointerId, {
          x: event.clientX,
          y: event.clientY,
        });
      },
      onPointerUp(event: ReactPointerEvent) {
        if (event.pointerType !== "touch") return;
        controller.end(event.pointerId);
      },
      onPointerCancel(event: ReactPointerEvent) {
        if (event.pointerType !== "touch") return;
        controller.end(event.pointerId);
      },
    };
  }

  return {
    bind,
    consumeSuppressedClick: () => controller.consumeSuppressedClick(),
    recentlyTriggered: () => controller.recentlyTriggered(),
  };
}
