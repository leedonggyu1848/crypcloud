import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { clampMenuPosition, type MenuItem } from "./contextMenu";

type Position = { left: number; top: number };

function enabledMenuItems(menu: HTMLElement | null) {
  if (!menu) return [];
  return [
    ...menu.querySelectorAll<HTMLButtonElement>(
      'button[role="menuitem"]:not(:disabled)',
    ),
  ];
}

function moveFocus(
  menu: HTMLElement | null,
  direction: "next" | "prev" | "first" | "last",
) {
  const buttons = enabledMenuItems(menu);
  if (!buttons.length) return;
  if (direction === "first") {
    buttons[0]?.focus();
    return;
  }
  if (direction === "last") {
    buttons[buttons.length - 1]?.focus();
    return;
  }
  const index = buttons.findIndex((button) => button === document.activeElement);
  const delta = direction === "next" ? 1 : -1;
  const next =
    index === -1
      ? direction === "next"
        ? 0
        : buttons.length - 1
      : (index + delta + buttons.length) % buttons.length;
  buttons[next]?.focus();
}

export function ContextMenu({
  anchor,
  items,
  label,
  onClose,
}: {
  anchor: { x: number; y: number };
  items: readonly MenuItem[];
  label: string;
  onClose: (restoreFocus?: boolean) => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<Position>({
    left: anchor.x,
    top: anchor.y,
  });

  useLayoutEffect(() => {
    const node = menuRef.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    setPosition(
      clampMenuPosition(
        anchor,
        { width: rect.width, height: rect.height },
        { width: window.innerWidth, height: window.innerHeight },
      ),
    );
  }, [anchor, items]);

  useEffect(() => {
    const first = enabledMenuItems(menuRef.current)[0];
    if (first) first.focus();
    else menuRef.current?.focus();
  }, [anchor]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        menuRef.current?.contains(event.target)
      )
        return;
      onClose(false);
    };
    const onScroll = (event: Event) => {
      if (
        event.target instanceof Node &&
        menuRef.current?.contains(event.target)
      )
        return;
      onClose(false);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose(true);
    };
    const onResize = () => onClose(false);
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    document.addEventListener("keydown", onEscape);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("keydown", onEscape);
      window.removeEventListener("resize", onResize);
    };
  }, [onClose]);

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveFocus(menuRef.current, "next");
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveFocus(menuRef.current, "prev");
    } else if (event.key === "Home") {
      event.preventDefault();
      moveFocus(menuRef.current, "first");
    } else if (event.key === "End") {
      event.preventDefault();
      moveFocus(menuRef.current, "last");
    } else if (event.key === "Tab") {
      onClose(false);
    }
  }

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={label}
      tabIndex={-1}
      className="context-menu"
      style={{ left: position.left, top: position.top }}
      onKeyDown={onKeyDown}
      onContextMenu={(event) => event.preventDefault()}
    >
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            tabIndex={-1}
            disabled={item.disabled}
            className={item.danger ? "danger" : undefined}
            onClick={() => {
              onClose(false);
              item.run();
            }}
          >
            {Icon && <Icon />}
            <span>{item.label}</span>
          </button>
        );
      })}
    </div>,
    document.body,
  );
}
