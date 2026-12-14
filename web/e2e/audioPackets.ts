import { execFileSync } from "node:child_process";
import { expect } from "@playwright/test";

function packets(input: Buffer) {
  const report = execFileSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "a:0",
      "-show_entries",
      "packet=data_hash",
      "-show_data_hash",
      "sha256",
      "-of",
      "default=nw=1:nk=1",
      "-i",
      "pipe:0",
    ],
    { input },
  );
  return report
    .toString()
    .split("\n")
    .filter((line) => line.startsWith("SHA256:"));
}

export function verifyAacCopy(original: Buffer, fragments: Buffer[]) {
  const source = packets(original);
  const copy = packets(Buffer.concat(fragments));
  // Container edit lists may drop the encoder priming packet at the start.
  expect(source.length).toBeGreaterThan(100);
  expect(copy).toEqual(source.slice(source.length - copy.length));
  expect(source.length - copy.length).toBeLessThanOrEqual(1);
}
