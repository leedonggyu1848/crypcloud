import { select } from "./viewProps";
import {
  createContext,
  useContext,
  createElement,
  type ComponentType,
} from "react";
import type { WorkspaceState } from "./useWorkspace";
import type { View } from "./library";

const publicKeys = [
  "busy",
  "run",
  "read",
  "close",
  "needsKey",
  "show",
  "progress",
  "trash",
  "openFiles",
  "enqueue",
  "data",
  "items",
  "dirs",
  "selected",
  "mark",
  "toggle",
  "syncing",
  "error",
  "folders",
  "path",
  "initialFiles",
  "requestKeys",
  "resumePanel",
  "folder",
  "item",
  "opened",
  "nav",
  "notify",
  "guard",
] as const;
type PublicState = Pick<WorkspaceState, (typeof publicKeys)[number]>;
const Context = createContext<PublicState | null>(null);
export const FeatureProvider = Context.Provider;
export function featureProps(state: WorkspaceState) {
  return select(state, publicKeys);
}
function useFields<K extends Field>(keys: readonly K[]) {
  const source = useContext(Context);
  if (!source) throw Error("Missing workspace feature provider");
  return select(source, keys);
}
type Field = keyof PublicState;
export type Fields<K extends Field> = Pick<PublicState, K>;
export type FileAction<K extends Field> = { file: View; state: Fields<K> };
export type HeaderAction<K extends Field> = { state: Fields<K> };

export function fileAction<K extends Field>(
  keys: readonly K[],
  Action: ComponentType<FileAction<K>>,
) {
  return function BoundFile({ file }: { file: View }) {
    return createElement(Action, { file, state: useFields(keys) });
  };
}
export function headerAction<K extends Field>(
  keys: readonly K[],
  Action: ComponentType<HeaderAction<K>>,
) {
  return function BoundHeader() {
    return createElement(Action, { state: useFields(keys) });
  };
}
export function panelBody<K extends Field>(
  keys: readonly K[],
  Content: ComponentType<Fields<K>>,
) {
  return function BoundPanel() {
    return createElement(Content, useFields(keys));
  };
}
