import { vi } from "vitest";
import type { Folder, Library } from "../api/schemas";
import type { CoreMenuState } from "./contextMenu";
import type { PublicState } from "./featureProps";
import type { View } from "./library";
export function makeFile(id: string, overrides: Partial<View> = {}): View {
  return {
    id,
    version: "00000000-0000-4000-8000-000000000001",
    folderId: null,
    name: `${id}.txt`,
    display: `${id}.txt`,
    revision: 1,
    modified: "2026-01-01T00:00:00.000Z",
    size: 12,
    mode: "PLAIN",
    mime: "text/plain",
    thumbnail: false,
    trashed: null,
    playback: null,
    favorite: false,
    ...overrides,
  };
}

export function makeFolder(
  id: string,
  overrides: Partial<Folder> = {},
): Folder {
  return {
    id,
    parentId: null,
    name: `folder-${id}`,
    revision: 1,
    trashed: false,
    ...overrides,
  };
}

export function createHarness(
  overrides: Partial<CoreMenuState & PublicState> = {},
) {
  const f1 = makeFile("f1");
  const f2 = makeFile("f2", { favorite: true });
  const d1 = makeFolder("d1");
  const data: Library = {
    vaultId: "00000000-0000-4000-8000-000000000099",
    keyCheck: null,
    folders: [d1],
    files: [f1, f2],
    used: 24,
    limit: 1000,
  };
  const spies = {
    run: vi.fn(async (job: (signal: AbortSignal) => Promise<unknown>) => {
      await job(new AbortController().signal);
    }),
    read: vi.fn(async (job: (signal: AbortSignal) => Promise<unknown>) => {
      await job(new AbortController().signal);
    }),
    close: vi.fn(),
    show: vi.fn(),
    progress: vi.fn(),
    openFiles: vi.fn(),
    enqueue: vi.fn(),
    mark: vi.fn(),
    toggle: vi.fn(),
    requestKeys: vi.fn(),
    pick: vi.fn(),
    edit: vi.fn(),
    nav: vi.fn(),
    notify: vi.fn(),
    open: vi.fn(),
    guard: vi.fn(async () => {}),
    needsKey: vi.fn((file: View) => file.mode === "ENCRYPTED"),
  };
  const base = {
    busy: false,
    trash: false,
    grid: false,
    hasNextPage: false,
    syncing: false,
    error: null,
    opened: true,
    folder: "",
    item: undefined,
    dialogSection: undefined,
    initialFiles: [],
    resumePanel: undefined,
    data,
    items: [f1, f2],
    dirs: [d1],
    folders: [d1],
    path: (id: string | null) => (id ? `내 저장소 / ${id}` : "내 저장소"),
    selected: new Set<string>(),
    ...spies,
    ...overrides,
  };
  return {
    f1,
    f2,
    d1,
    spies,
    core: base as CoreMenuState,
    pub: base as PublicState,
  };
}
