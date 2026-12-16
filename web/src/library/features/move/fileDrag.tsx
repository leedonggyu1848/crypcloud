import { SESSION_RESET_EVENT } from "../../../shared/sessionEvents";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type PointerEvent,
} from "react";
import {
  FILE_DRAG_TYPE,
  isInternalFileDrag,
  type FileDragEnvironment,
  type FileDragHook,
} from "../../fileDrag";
import {
  canDropOnFolder,
  canStartFileDrag,
  performDragMove,
  resolveDragBatch,
  type ResolvedDragBatch,
} from "./dragMove";
import { useAutoScroll } from "./autoScroll";
import "./drag.css";

type Session = Extract<ResolvedDragBatch, { ok: true }> & {
  folder: string;
  opened: boolean;
};

function element(target: EventTarget) {
  return target instanceof Element ? target : null;
}

// Only arm a row for a mouse gesture. Keep touch long-press and row
// controls (download, location, etc.) independent of HTML drag and drop.
function armRow(event: PointerEvent<HTMLElement>, enabled: boolean) {
  const target = element(event.target);
  const row = target?.closest<HTMLElement>("[data-drag-file]");
  if (!row) return;
  row.draggable =
    enabled &&
    event.pointerType === "mouse" &&
    event.button === 0 &&
    !target?.closest("button:not(.filename),input,a,select,textarea");
}

function destination(
  event: DragEvent<HTMLElement>,
  session: Session | null,
  env: FileDragEnvironment,
) {
  if (
    !session ||
    session.folder !== env.folder ||
    session.opened !== env.opened
  )
    return null;
  const node = element(event.target)?.closest<HTMLElement>(
    "[data-drop-folder]",
  );
  const id = node?.dataset.dropFolder;
  if (!node || id === undefined || !event.currentTarget.contains(node))
    return null;
  return canDropOnFolder(id, session.batch, env) ? node : null;
}

function useSession() {
  const [session, set] = useState<Session | null>(null);
  const hovered = useRef<HTMLElement | null>(null);
  const highlight = useCallback((next: HTMLElement | null) => {
    if (hovered.current === next) return;
    if (hovered.current) delete hovered.current.dataset.dropOver;
    if (next) next.dataset.dropOver = "true";
    hovered.current = next;
  }, []);
  const stop = useCallback(() => {
    highlight(null);
    set(null);
  }, [highlight]);
  const active = !!session;
  useAutoScroll(active);
  useEffect(() => {
    if (!active) return undefined;
    window.addEventListener("dragend", stop);
    window.addEventListener("drop", stop);
    window.addEventListener(SESSION_RESET_EVENT, stop);
    return () => {
      window.removeEventListener("dragend", stop);
      window.removeEventListener("drop", stop);
      window.removeEventListener(SESSION_RESET_EVENT, stop);
      highlight(null);
    };
  }, [active, stop, highlight]);
  return { session, set, highlight, stop };
}

const useMoveDrag: FileDragHook = (env) => {
  const { session, set, highlight, stop } = useSession();
  const ghost = useRef<HTMLDivElement>(null);
  const enabled = canStartFileDrag(env);
  // Windowed scrolling can temporarily fetch another page. Reject drops
  // during validation without discarding the original revision snapshot.
  const blocked =
    env.busy || env.trash || !!env.panel || !!env.warning || !!env.error;
  useEffect(() => {
    if (
      session &&
      (blocked ||
        session.folder !== env.folder ||
        session.opened !== env.opened)
    )
      stop();
  }, [blocked, session, env.folder, env.opened, stop]);
  function start(event: DragEvent<HTMLElement>) {
    const row = element(event.target)?.closest<HTMLElement>("[data-drag-file]");
    if (!row) return;
    const file = env.items.find((item) => item.id === row.dataset.dragFile);
    if (!enabled || !file || !row.draggable) {
      event.preventDefault();
      return;
    }
    const choice = resolveDragBatch(file, env.items, env.selected);
    if (!choice.ok) {
      event.preventDefault();
      env.notify(choice.message);
      return;
    }
    event.dataTransfer.effectAllowed = "move";
    // Carry neither plaintext names nor IDs outside the originating tab.
    event.dataTransfer.setData(FILE_DRAG_TYPE, "move");
    if (ghost.current) {
      ghost.current.textContent = choice.batch.length + "개 파일 이동";
      event.dataTransfer.setDragImage(ghost.current, 12, 12);
    }
    // A windowed row can leave the DOM before its dragend bubbles.
    row.addEventListener("dragend", stop, { once: true });
    set({ ...choice, folder: env.folder, opened: env.opened });
  }
  return {
    preview: <div ref={ghost} className="drag-ghost" aria-hidden="true" />,
    handlers: {
      onPointerDownCapture: (event) => armRow(event, enabled),
      onDragStart: start,
      onDragOverCapture(event) {
        if (!isInternalFileDrag(event.dataTransfer)) return;
        event.preventDefault();
        event.stopPropagation();
        const node = destination(event, session, env);
        event.dataTransfer.dropEffect = node ? "move" : "none";
        highlight(node);
      },
      onDragLeave(event) {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        )
          highlight(null);
      },
      onDropCapture(event) {
        if (!isInternalFileDrag(event.dataTransfer)) return;
        event.preventDefault();
        event.stopPropagation();
        const id = destination(event, session, env)?.dataset.dropFolder;
        stop();
        if (session && id !== undefined) void performDragMove(env, session, id);
      },
    },
  };
};
export default useMoveDrag;
