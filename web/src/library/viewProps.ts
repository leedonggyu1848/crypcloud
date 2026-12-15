import type { WorkspaceState } from "./useWorkspace";

// Project at runtime as well as in TypeScript. Only declared fields reach a view.
export function select<T extends object, K extends keyof T>(
  source: T,
  keys: readonly K[],
): Pick<T, K>;
export function select<T extends object>(
  source: T,
  keys: readonly (keyof T)[],
) {
  return Object.fromEntries(keys.map((key) => [key, source[key]]));
}
export function headerProps(state: WorkspaceState) {
  return select(state, [
    "data",
    "isFetching",
    "validating",
    "opened",
    "setOpened",
    "query",
    "close",
    "nav",
    "folder",
    "trail",
    "trash",
    "filter",
    "items",
    "busy",
    "toggle",
    "multi",
    "mark",
    "input",
    "controls",
    "hasNextPage",
    "dirs",
    "selected",
    "grid",
    "show",
    "run",
    "notify",
  ]);
}
export function dialogProps(state: WorkspaceState) {
  return select(state, [
    "run",
    "item",
    "dir",
    "folder",
    "folders",
    "nav",
    "path",
    "opened",
    "busy",
    "progress",
    "notify",
    "panel",
    "dialogSection",
    "needsKey",
    "open",
    "close",
    "data",
    "error",
    "resumePanel",
    "setOpened",
    "resumeDialog",
    "warning",
    "read",
    "preview",
    "editPreview",
    "guard",
    "enqueue",
    "account",
  ]);
}
export function listProps(state: WorkspaceState) {
  return select(state, [
    "menu",
    "warning",
    "displayOnly",
    "error",
    "opened",
    "setMenu",
    "vaultSearch",
    "path",
    "nav",
    "dirs",
    "trash",
    "busy",
    "run",
    "edit",
    "show",
    "multi",
    "selected",
    "mark",
    "folders",
    "data",
    "sorting",
    "filter",
    "filtered",
    "index",
    "search",
    "items",
    "grid",
    "pick",
    "open",
    "hasNextPage",
    "toggle",
    "notify",
    "needsKey",
    "panel",
    "folder",
  ]);
}
export function sidebarProps(state: WorkspaceState) {
  return select(state, [
    "compact",
    "uploadQueue",
    "filter",
    "nav",
    "folder",
    "busy",
    "control",
    "logout",
  ]);
}
