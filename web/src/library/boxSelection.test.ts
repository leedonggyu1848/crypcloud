import { expect, test } from "vitest";
import { overlappingIndices } from "./boxSelection";

const grid = {
  left: 40,
  top: 20,
  width: 100,
  height: 40,
  gap: 10,
  pitch: 50,
  columns: 3,
};
test("card gutters and edges don't select adjacent cards", () => {
  expect(
    overlappingIndices({ left: 140, top: 20, width: 10, height: 100 }, grid, 9),
  ).toEqual([]);
  expect(
    overlappingIndices({ left: 40, top: 60, width: 400, height: 10 }, grid, 9),
  ).toEqual([]);
  expect(
    overlappingIndices({ left: 139, top: 59, width: 12, height: 12 }, grid, 9),
  ).toEqual([0, 1, 3, 4]);
});
test("partial final grid rows clip hits to existing items", () => {
  expect(
    overlappingIndices(
      { left: 150, top: 70, width: 400, height: 500 },
      grid,
      8,
    ),
  ).toEqual([4, 5, 7]);
});
test("scrolled lists include rows above the mounted window", () => {
  const rows = { ...grid, top: -4000, columns: 1, pitch: 40 };
  expect(
    overlappingIndices(
      { left: 20, top: -4000, width: 22, height: 4040 },
      rows,
      200,
    ),
  ).toEqual(Array.from({ length: 101 }, (_, i) => i));
  expect(
    overlappingIndices({ left: 20, top: 40, width: 22, height: 40 }, rows, 200),
  ).toEqual([101]);
});
