import { test, expect } from "vitest";
import { pipeline } from "./pipeline";
test("one part ahead, ordered writes, stop on failure", async () => {
  const events: string[] = [];
  await expect(
    pipeline(
      1,
      5,
      new AbortController().signal,
      async (i) => {
        events.push("read" + i);
        return i;
      },
      async (i, v) => {
        expect(i).toBe(v);
        events.push("write" + i);
        if (i === 2) throw Error("stop");
      },
    ),
  ).rejects.toThrow("stop");
  expect(events).toEqual(["read1", "read2", "write1", "read3", "write2"]);
});
