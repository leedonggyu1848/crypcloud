import { expect, test } from "vitest";
import { remuxRanges } from "./remux";
const limit = 32 * 1024 * 1024;
const sample = (offset: number, dts: number, size = 1) => ({
  offset,
  dts,
  size,
});
test("inspection bounds interleaved spans per track and includes the entire tail", () => {
  const track = {
    id: 1,
    timescale: 10,
    samples: [
      sample(0, 0),
      sample(limit - 1, 39),
      sample(limit, 40),
      sample(limit + 1, 85),
    ],
  };
  expect(remuxRanges([track], [4, 8], limit + 2)).toEqual([
    [{ id: 1, start: 0, end: 2, first: 0, last: limit }],
    [{ id: 1, start: 2, end: 4, first: limit, last: limit + 2 }],
  ]);
  expect(() => remuxRanges([track], [8], limit + 2)).toThrow("크기 초과");
  expect(() => remuxRanges([track], [4, 8], limit + 1)).toThrow("크기 초과");
});
test("combined output must fit with both track headers and protection", () => {
  const video = { id: 1, timescale: 1, samples: [sample(0, 0, limit / 2)] };
  const audio = {
    id: 2,
    timescale: 1,
    samples: [sample(limit / 2, 0, limit / 2)],
  };
  expect(() => remuxRanges([video, audio], [4], limit)).toThrow("크기 초과");
});
