import { allFiles, buildSections, sections } from "./sections";
import { panelEntries, panelTitle } from "./panels";
import { select } from "./viewProps";
import { expect, test } from "vitest";
import type { ComponentProps } from "react";
import type { ActionSlot } from "./ActionSlot";

const slots = {
  More: true,
  Row: true,
  Help: true,
  Original: true,
  Summary: true,
  Tools: true,
  Details: true,
  Toolbar: true,
  Selection: true,
} satisfies Record<ComponentProps<typeof ActionSlot>["name"], true>;

const features = import.meta.glob<Record<string, unknown>>(
  "./features/*/actions.tsx",
  { eager: true },
);
for (const [path, actions] of Object.entries(features)) {
  test(`${path} exports components for known slots`, () => {
    expect(Object.keys(actions).length).toBeGreaterThan(0);
    for (const [name, action] of Object.entries(actions)) {
      expect(Object.hasOwn(slots, name), name).toBe(true);
      expect(action).toBeTypeOf("function");
    }
  });
}

test("a section can be added or removed independently of its position", () => {
  const section = { ...allFiles, id: "example", title: "예시" };
  const standalone = buildSections([]);
  expect(buildSections([section])).toEqual([...standalone, section]);
  expect(buildSections([])).toEqual(standalone);
  expect(() => buildSections([allFiles])).toThrow("Invalid section ID");
  expect(() => buildSections([{ ...section, id: "" }])).toThrow(
    "Invalid section ID",
  );
  expect(new Set(sections.map((s) => s.id)).size).toBe(sections.length);
});
test("panel discovery preserves titles for built-in and feature dialogs", () => {
  expect(panelTitle("keys")).toBe("키 설정");
  for (const panel of panelEntries) {
    expect(panelTitle(panel.id)).toBe(panel.title);
    expect(panel.Content).toBeTypeOf("function");
  }
});

test("project only requested props without reading unrelated workspace fields", () => {
  const source = {
    busy: false,
    run: () => true,
    get privateField(): never {
      throw Error("unexpected access");
    },
  };
  const props = select(source, ["busy", "run"]);
  expect(Object.keys(props)).toEqual(["busy", "run"]);
  expect(props.run).toBe(source.run);
  expect(select(source, [])).toEqual({});
});
