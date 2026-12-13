import { expect, test } from "vitest";
import { timeline } from "./transcode";

test("rendition timing is deterministic through the last fractional frame", () => {
  expect(timeline(8)).toEqual([4, 4]);
  expect(timeline(8.125)).toEqual([4, 4, 0.125]);
  expect(timeline(36000)).toHaveLength(9000);
  for (const invalid of [NaN, 0, -1, Infinity, 80000])
    expect(() => timeline(invalid)).toThrow();
});
