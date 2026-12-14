import type { ComponentType } from "react";
import type { Folder } from "../api/schemas";
import type { Field, Fields, PublicState } from "./featureProps";
import type { View } from "./library";
import { select } from "./viewProps";

export type MenuTarget =
  | { kind: "empty" }
  | { kind: "file"; file: View }
  | { kind: "folder"; folder: Folder }
  | { kind: "selection"; files: View[]; folders: Folder[] };

export type ContextEntry =
  | { kind: "empty" }
  | { kind: "file"; file: View }
  | { kind: "folder"; folder: Folder };

export type MenuItem = {
  id: string;
  label: string;
  icon?: ComponentType;
  disabled?: boolean;
  danger?: boolean;
  order: number;
  run: () => void;
};

export type MenuContributor = {
  build: (target: MenuTarget, state: PublicState) => MenuItem[];
};

export function menuContributor<K extends Field>(
  keys: readonly K[],
  build: (target: MenuTarget, state: Fields<K>) => MenuItem[],
): MenuContributor {
  return {
    build(target, source) {
      return build(target, select(source, keys));
    },
  };
}
