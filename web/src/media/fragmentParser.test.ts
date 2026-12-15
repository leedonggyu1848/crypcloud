import { expect, test, vi } from "vitest";
import { fragmentParser } from "./fragmentParser";
import { stepOf } from "../api/failureStep";
import { fallbackProblem, memoryBudget } from "./videoInput";
import { threadBudget } from "./streamCopy";
import { activity } from "./copyActivity";

function box(name: string, size = 9) {
  const data = new Uint8Array(9);
  new DataView(data.buffer).setUint32(0, size);
  data.set(new TextEncoder().encode(name), 4);
  return data;
}
const init = [...box("ftyp"), ...box("moov")],
  part = [...box("moof"), ...box("mdat")];
test("every byte boundary including split headers and coalesced fragments", () => {
  const bytes = new Uint8Array([...init, ...part, ...part]);
  for (let split = 0; split <= bytes.length; split++) {
    const result: number[][] = [];
    const parser = fragmentParser(3, (data, index) => {
      expect(index).toBe(result.length);
      result.push([...new Uint8Array(data)]);
    });
    parser.write(bytes.subarray(0, split));
    parser.write(bytes.subarray(split));
    parser.finish();
    expect(result).toEqual([init, part, part]);
  }
});
test.each([
  [...init, ...part.slice(0, -1)],
  [...init, ...part, ...part],
  [...init, ...box("mdat")],
  [...init, ...box("moof", 0)],
  [...part, ...init],
])("reject incomplete or unexpected output", (...bytes) => {
  const parser = fragmentParser(2, vi.fn());
  expect(() => {
    parser.write(new Uint8Array(bytes));
    parser.finish();
  }).toThrow("불완전");
});
test("oversize is rejected at the header", () => {
  const parser = fragmentParser(2, vi.fn());
  expect.assertions(1);
  try {
    parser.write(box("ftyp", 32 * 1024 * 1024));
  } catch (error) {
    expect(stepOf(error)).toBe("SEGMENT_SIZE");
  }
});
test("only isolated streaming bypasses whole-file memory budget", () => {
  const file = { size: memoryBudget, read: vi.fn() };
  vi.stubGlobal("crossOriginIsolated", false);
  expect(fallbackProblem(file, 1)).toContain("512 MiB");
  vi.stubGlobal("crossOriginIsolated", true);
  expect(fallbackProblem(file, 2 * memoryBudget)).toBeUndefined();
  vi.stubGlobal("SharedArrayBuffer", undefined);
  expect(fallbackProblem(file, 1)).toContain("512 MiB");
});
test.each([
  [2, 8, 1],
  [8, 2, 1],
  [4, 4, 2],
  [32, 8, 4],
])(
  "worker budget for %i cores with %i GB",
  (hardwareConcurrency, deviceMemory, threads) => {
    vi.stubGlobal("navigator", { hardwareConcurrency, deviceMemory });
    expect(threadBudget()).toBe(threads);
  },
);
test("late progress cannot reactivate cancelled jobs", () => {
  const job = activity(
    360,
    { duration: 5, bytes: 2, audio: false, sourceHeight: 720, codecs: "avc" },
    vi.fn(),
  );
  job.start("WebCodecs");
  job.encode(4);
  job.encode(2);
  expect(job.current.encoded).toBe(4);
  job.current.cancel();
  job.finish(true);
  expect(job.current.state).toBe("cancelled");
  expect(job.signal.aborted).toBe(true);
});
