import {
  useCallback,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  buildContextMenu,
  entryKey,
  isEditableTarget,
  resolveContextTarget,
  type ContextEntry,
  type MenuTarget,
} from "./contextMenu";
import { usePublicState } from "./featureProps";
import { useLongPress, type Point } from "./longPress";
import { fileKey, folderKey } from "./selection";
import type { listProps } from "./viewProps";

type ListState = ReturnType<typeof listProps>;

function currentMenu(state: ListState) {
  const anchor = state.menu;
  if (!anchor || state.panel) return null;
  const key = anchor.key;
  if (!key) return { anchor, target: { kind: "empty" } as const };
  const folder = state.dirs.find((f) => folderKey(f) === key);
  const file = state.items.find((f) => fileKey(f) === key);
  const entry: ContextEntry | undefined = folder
    ? { kind: "folder", folder }
    : file
      ? { kind: "file", file }
      : undefined;
  if (!entry) return null;
  return { anchor, target: resolveContextTarget(entry, state).target };
}

function isContextShortcut(event: ReactKeyboardEvent) {
  return event.key === "ContextMenu" || (event.shiftKey && event.key === "F10");
}

function menuLabel(target: MenuTarget, trash: boolean) {
  if (target.kind === "empty") return "목록 작업 메뉴";
  if (trash) return "휴지통 작업 메뉴";
  if (target.kind === "file") return "파일 작업 메뉴";
  if (target.kind === "folder") return "폴더 작업 메뉴";
  return "선택 항목 작업 메뉴";
}

function elementAnchor(element: Element): Point {
  const rect = element.getBoundingClientRect();
  return {
    x: rect.left + Math.min(rect.width / 2, 48),
    y: rect.top + Math.min(rect.height, 44),
  };
}

function useMenuActions(state: ListState) {
  const { setMenu } = state;
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const openEntry = useCallback(
    (entry: ContextEntry, anchor: Point, trigger?: HTMLElement | null) => {
      const { nextSelection } = resolveContextTarget(entry, state);
      if (nextSelection) state.mark(nextSelection);
      returnFocusRef.current = trigger ?? null;
      setMenu({
        ...anchor,
        key: entry.kind === "empty" ? undefined : entryKey(entry),
      });
    },
    [state, setMenu],
  );

  const longPress = useLongPress<ContextEntry>((entry, point) => {
    const active =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    openEntry(entry, point, active);
  });

  const close = useCallback(
    (restoreFocus = false) => {
      setMenu(undefined);
      if (restoreFocus) {
        const target = returnFocusRef.current;
        returnFocusRef.current = null;
        target?.focus();
      }
    },
    [setMenu],
  );

  return { longPress, openEntry, close };
}

export function useFileListMenu(state: ListState) {
  const publicState = usePublicState();
  const { longPress, openEntry, close } = useMenuActions(state);
  const activeMenu = currentMenu(state);
  const items = activeMenu
    ? buildContextMenu(activeMenu.target, state, publicState)
    : [];

  function isTargetFolder(id: string) {
    return (
      activeMenu?.target.kind === "folder" && activeMenu.target.folder.id === id
    );
  }

  function isTargetFile(id: string) {
    return (
      activeMenu?.target.kind === "file" && activeMenu.target.file.id === id
    );
  }

  function handlers(entry: ContextEntry) {
    const touch = longPress.bind(entry);
    return {
      ...touch,
      onContextMenu(event: ReactMouseEvent<HTMLElement>) {
        if (isEditableTarget(event.target)) return;
        event.preventDefault();
        event.stopPropagation();
        if (longPress.recentlyTriggered()) return;
        const trigger =
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : event.currentTarget;
        openEntry(entry, { x: event.clientX, y: event.clientY }, trigger);
      },
      onKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
        if (!isContextShortcut(event) || isEditableTarget(event.target)) return;
        event.preventDefault();
        event.stopPropagation();
        const focused =
          document.activeElement instanceof HTMLElement &&
          event.currentTarget.contains(document.activeElement)
            ? document.activeElement
            : event.currentTarget;
        openEntry(entry, elementAnchor(focused), focused);
      },
    };
  }

  function onClickCapture(event: ReactMouseEvent<HTMLElement>) {
    if (
      !(event.target instanceof Node) ||
      !event.currentTarget.contains(event.target)
    )
      return;
    if (!event.detail || !longPress.consumeSuppressedClick()) return;
    event.preventDefault();
    event.stopPropagation();
  }

  return {
    activeMenu,
    items,
    label: activeMenu ? menuLabel(activeMenu.target, state.trash) : "",
    close,
    handlers,
    onClickCapture,
    isTargetFolder,
    isTargetFile,
  };
}
