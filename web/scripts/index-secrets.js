/** @param {import("../src/library/useWorkspace").WorkspaceState} state
 * @param {boolean} opened */
export function checkSecrets(state, opened) {
  if (state.opened !== opened || state.index.status !== "complete")
    throw Error("Wrong key or index state");
  const { items, dirs } = state.index.search("secret-");
  if (items.length !== (opened ? 2000 : 0) || dirs.length !== (opened ? 1 : 0))
    throw Error("Wrong file or folder name visibility");
  if (state.folders.some((f) => f.name === "secret-folder") !== opened)
    throw Error("Wrong browse folder visibility");
}
