import { answer } from "../shared/decisionStore";
import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import {
  Visits,
  knownTrail,
  resolveTrail,
  sameLocation,
  type Visit,
} from "./navigation";
import { allFiles } from "./sections";
import type { WorkspaceState } from "./useWorkspace";
import { mayLeave } from "./text/leave";

type Settings = { open: boolean; setOpen: (open: boolean) => void };

function snapshot(state: WorkspaceState, settings: Settings): Visit {
  return {
    folder: state.folder,
    section: state.filter,
    search: state.search,
    vaultSearch: state.vaultSearch,
    multi: state.multi,
    selected: state.selected,
    panel: state.panel,
    itemId: state.item?.id,
    editingId: state.editingId,
    dash: state.preview?.dash,
    settings: settings.open,
    menu: state.menu,
    trail: state.trail.length
      ? state.trail.map((f) => f.id)
      : knownTrail(state.folder, state.directories),
    scroll: window.scrollY,
  };
}
function restoreDialog(state: WorkspaceState, visit: Visit) {
  if (!visit.panel) return;
  const item = state.items.find((f) => f.id === visit.itemId);
  if (visit.itemId && !item) {
    state.notify("파일 목록이 변경되었습니다. 다시 열어 주세요.");
    return;
  }
  state.pick(item);
  state.edit(visit.editingId);
  if (visit.panel === "preview" && item) {
    state.show("preview");
    state.restoreVisit.open(item, visit.dash);
  } else state.show(visit.panel);
}

function restore(
  state: WorkspaceState,
  settings: Settings,
  visit: Visit,
  here: Visit,
) {
  if (state.panel) state.dismiss();
  settings.setOpen(visit.settings);
  state.notify("");
  const moved = !sameLocation(visit, here);
  if (moved) state.restoreVisit.nav(visit.folder, visit.section);
  if (moved || visit.vaultSearch !== here.vaultSearch)
    state.requestIndex(visit.vaultSearch, "search");
  state.query(visit.search);
  state.toggle(visit.multi);
  state.mark(visit.selected);
  restoreDialog(state, visit);
}

function canLeave(state: WorkspaceState, signal: AbortSignal) {
  answer(null);
  if (state.busy) {
    state.notify("진행 중인 작업이 끝난 후 이동하세요.");
    return false;
  }
  const decision = mayLeave();
  if (typeof decision !== "boolean")
    signal.addEventListener("abort", () => answer(null), { once: true });
  return decision;
}

export function useWorkspaceHistory(
  state: WorkspaceState,
  settings: Settings,
  active: boolean,
) {
  const [visits] = useState(() => new Visits());
  const pending = useRef<Visit | undefined>(undefined);
  const opened = useRef(state.opened);
  const restoreLatest = useEffectEvent((visit: Visit, id: unknown) => {
    const here = snapshot(state, settings);
    restore(state, settings, visit, here);
    state.setMenu(visit.menu);
    pending.current = visit;
    if (visit.folder && !sameLocation(here, visit))
      void checkFolder(state, visit, id, visits);
  });
  useLayoutEffect(() => {
    if (!active) return undefined;
    const original = history.scrollRestoration;
    window.scrollTo(0, visits.savedScroll);
    history.scrollRestoration = "manual";
    const scroll = () => {
      if (location.hash !== "#admin") visits.scroll(window.scrollY);
    };
    window.addEventListener("scroll", scroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", scroll);
      history.scrollRestoration = original;
    };
  }, [visits, active]);
  useLayoutEffect(() => {
    const here = snapshot(state, settings);
    if (active) visits.record(here);
    if (!state.opened && opened.current) visits.clearSearch();
    opened.current = state.opened;
    const pop = (event: PopStateEvent) => void navigate(event);
    async function navigate(event: PopStateEvent) {
      const data: unknown = event.state;
      if (!data || typeof data !== "object" || !("view" in data))
        return visits.cancelDecision();
      const visit = await visits.pop(data.view, (signal) =>
        canLeave(state, signal),
      );
      if (visit) restoreLatest(visit, data.view);
    }
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  });
  useLayoutEffect(() => {
    const visit = pending.current;
    if (!active || !visit || !state.data || state.validating) return;
    if (visit.folder === state.folder) window.scrollTo(0, visit.scroll);
    pending.current = undefined;
  });
}

async function checkFolder(
  state: WorkspaceState,
  visit: Visit,
  id: unknown,
  visits: Visits,
) {
  const result = await state.refreshDirectories();
  const current: unknown = history.state;
  if (
    !current ||
    typeof current !== "object" ||
    !("view" in current) ||
    current.view !== id
  )
    return;
  if (!result.data || result.isError) return;
  const { folder, protectedName, trail } = resolveTrail(
    visit.trail,
    result.data,
    visit.folder,
  );
  if (folder !== visit.folder) {
    visits.replaceFolder(folder, allFiles, trail);
    state.nav(folder, allFiles);
    state.notify("폴더가 삭제되었거나 이동되어 상위 위치로 돌아왔습니다.");
  }
  if (protectedName && !state.opened) state.show("keys");
}
