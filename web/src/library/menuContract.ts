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
  run: () => void | Promise<void>;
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

export function clampMenuPosition(
  anchor: { x: number; y: number },
  menu: { width: number; height: number },
  viewport: { width: number; height: number },
  margin = 8,
) {
  const fit = (pos: number, size: number, limit: number) =>
    pos + size + margin <= limit
      ? Math.max(margin, pos)
      : Math.max(margin, Math.min(pos - size, limit - size - margin));
  return {
    left: fit(anchor.x, menu.width, viewport.width),
    top: fit(anchor.y, menu.height, viewport.height),
  };
}

export function isEditableTarget(target: EventTarget | null) {
  return (
    target instanceof Element &&
    !!target.closest(
      'input:not([type="checkbox"]):not([type="radio"]), textarea, select, [contenteditable="true"], [contenteditable=""]',
    )
  );
}
