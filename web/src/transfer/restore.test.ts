import { expect, test } from "vitest";
import { TEXT_LIMIT, textPreview } from "./restore";
test.each([
  ["한", 1],
  ["한", 2],
  ["😀", 1],
  ["😀", 2],
  ["😀", 3],
] as const)(
  "preserve raw bytes including a partial %s after %i bytes",
  async (char, n) => {
    const prefix = "a".repeat(100000 - n);
    const blob = textPreview(
      new TextEncoder().encode(prefix + char).buffer,
      "text/plain",
    );
    expect(
      new TextDecoder().decode(await blob.arrayBuffer(), { stream: true }),
    ).toBe(prefix);
    expect(blob.size).toBe(TEXT_LIMIT);
  },
);
test("keep the last complete character at exactly the preview limit", async () => {
  const body = "a".repeat(99997) + "한";
  const blob = textPreview(
    new TextEncoder().encode(body).buffer,
    "application/json",
  );
  expect(blob.size).toBe(100000);
  expect(await blob.text()).toBe(body);
});
