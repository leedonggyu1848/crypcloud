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
test("segment count enforces 1 to 19,999 media segments and output fits at 32 MiB", () => {
  const track = { id: 1, timescale: 1, samples: [sample(0, 0, 1)] };
  expect(() => remuxRanges([track], [], 1)).toThrow("구간 수 초과");
  expect(remuxRanges([track], [4], 1)).toHaveLength(1);
  const maxCuts = Array.from({ length: 19_999 }, (_, i) => (i + 1) * 4);
  expect(remuxRanges([track], maxCuts, 1)).toHaveLength(19_999);
  expect(() => remuxRanges([track], [...maxCuts, 20_000 * 4], 1)).toThrow(
    "구간 수 초과",
  );
  // Single track output overhead is 16 (GCM tag) + 16 (trun) + 128 (moof/mdat).
  const maxSample = limit - 160;
  expect(
    remuxRanges(
      [{ id: 1, timescale: 1, samples: [sample(0, 0, maxSample)] }],
      [4],
      maxSample,
    ),
  ).toHaveLength(1);
  expect(() =>
    remuxRanges(
      [{ id: 1, timescale: 1, samples: [sample(0, 0, maxSample + 1)] }],
      [4],
      maxSample + 1,
    ),
  ).toThrow("크기 초과");
});
