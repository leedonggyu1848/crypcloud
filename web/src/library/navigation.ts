import { folderTrail, type Panel } from "./library";
import type { Section } from "./sections";
import type { Folder } from "../api/schemas";

// Only the opaque id travels to history.state. Keep search text in this tab,
// never retain decrypted file metadata, preview contents or File objects.
export type MenuVisit = { x: number; y: number; key?: string };
export type Visit = {
  folder: string;
  section: Section;
  search: string;
  vaultSearch: boolean;
  multi: boolean;
  selected: ReadonlySet<string>;
  panel?: Panel;
  editingId?: string;
  itemId?: string;
  dash?: boolean;
  settings: boolean;
  menu?: MenuVisit;
  trail: string[];
  scroll: number;
};

function depth(v: Visit) {
  return (
    Number(Boolean(v.search.trim() || v.vaultSearch)) +
    Number(v.multi) +
    Number(Boolean(v.panel || v.settings || v.menu))
  );
}
export function sameLocation(a: Visit, b: Visit) {
  return a.folder === b.folder && a.section.id === b.section.id;
}
type Entry = { id: string; visit: Visit };
export class Visits {
  private entries: Entry[] = [];
  private at = -1;
  private closing?: { index: number; visit: Visit };
  private deciding?: AbortController;
  private get current() {
    return this.entries[this.at];
  }
  get savedScroll() {
    return this.current?.visit.scroll ?? 0;
  }
  replaceFolder(folder: string, section: Section, trail: string[]) {
    if (!this.current) return;
    Object.assign(this.current.visit, { folder, section, trail });
  }
  clearSearch() {
    for (const { visit } of this.entries) {
      visit.search = "";
      visit.vaultSearch = false;
    }
  }
  scroll(top: number) {
    if (this.current && !this.closing && !this.deciding)
      this.current.visit.scroll = top;
  }
  record(visit: Visit) {
    // The browser has moved but the workspace still shows the prior visit.
    if (this.deciding) return;
    if (this.closing) {
      this.closing.visit = visit;
      return;
    }
    const current = this.current;
    if (!current || !sameLocation(current.visit, visit)) {
      // Opening a folder through its menu consumes the menu step.
      if (current?.visit.menu) current.visit = visit;
      else this.add(visit);
      return;
    }
    if (!visit.trail.length) visit.trail = current.visit.trail;
    const change = depth(visit) - depth(current.visit);
    if (change > 0) this.add(visit);
    else if (change < 0) this.close(visit);
    else current.visit = visit;
  }
  private add(visit: Visit) {
    const id = crypto.randomUUID();
    if (this.current) history.pushState({ view: id }, "");
    else history.replaceState({ view: id }, "");
    this.entries.splice(++this.at, Infinity, { id, visit });
  }
  private close(visit: Visit) {
    let index = this.at;
    while (index > 0 && depth(this.entries[index]!.visit) > depth(visit)) {
      const prior = this.entries[index - 1]!.visit;
      if (!sameLocation(prior, visit) || depth(prior) < depth(visit)) break;
      index--;
    }
    if (index === this.at) this.current!.visit = visit;
    else {
      // history.go is asynchronous. Preserve UI actions that race the pop.
      this.closing = { index, visit };
      history.go(index - this.at);
    }
  }
  private restart() {
    // A previous document or login owns this id. Start a new local chain
    // here, otherwise the next close would wait forever for an unknown id.
    const active = this.closing?.visit ?? this.current?.visit;
    this.closing = undefined;
    this.at = -1;
    if (active) this.add(active);
    return undefined;
  }
  cancelDecision() {
    this.deciding?.abort();
    this.deciding = undefined;
  }
  async pop(
    id: unknown,
    mayLeave: (signal: AbortSignal) => boolean | Promise<boolean>,
  ): Promise<Visit | undefined> {
    this.cancelDecision();
    const index = this.entries.findIndex((entry) => entry.id === id);
    if (index < 0) return this.restart();
    const pending = this.closing;
    this.closing = undefined;
    if (index === pending?.index) {
      this.at = index;
      this.record(pending.visit);
      return undefined;
    }
    if (index === this.at) return undefined;
    const decision = new AbortController();
    this.deciding = decision;
    try {
      const allowed = await mayLeave(decision.signal);
      if (
        decision.signal.aborted ||
        (history.state && history.state.view !== id)
      )
        return undefined;
      if (!allowed) {
        this.closing = { index: this.at, visit: this.current!.visit };
        history.go(this.at - index);
        return undefined;
      }
      this.at = index;
      return this.current!.visit;
    } finally {
      if (this.deciding === decision) this.deciding = undefined;
    }
  }
}

export function knownTrail(folder: string, directories?: Folder[]) {
  if (!folder || !directories) return [];
  return folderTrail(new Map(directories.map((f) => [f.id, f])), folder).map(
    (f) => f.id,
  );
}

// Walk from the root so a folder moved elsewhere cannot silently change
// the destination. The last matching ancestor is still safe to browse.
export function resolveTrail(trail: string[], folders: Folder[], target = "") {
  if (!trail.length) trail = knownTrail(target, folders);
  const tree = new Map(folders.map((folder) => [folder.id, folder]));
  let folder = "";
  let protectedName = false;
  for (const id of trail) {
    const node = tree.get(id);
    if (!node || node.trashed || (node.parentId ?? "") !== folder) break;
    folder = id;
    protectedName ||= !!node.sealedName;
  }
  return {
    folder,
    protectedName,
    trail: trail.slice(0, trail.indexOf(folder) + 1),
  };
}
