import { expect, test } from "vitest";
import { decodeText, encodeText } from "./encoding";

test("preserve UTF-8 BOM, CRLF and final newline", () => {
  const source = decodeText(new TextEncoder().encode("\ufeff가\r\n나\r\n"));
  expect(source.text).toBe("가\r\n나\r\n");
  expect(encodeText(source, "A\nB")).toEqual(
    new TextEncoder().encode("\ufeffA\r\nB\r\n"),
  );
  expect(encodeText({ ...source, text: "plain", bom: false }, "A\n")).toEqual(
    new TextEncoder().encode("A"),
  );
});
test("Korean legacy input must be representable or explicitly converted", () => {
  const source = decodeText(Uint8Array.of(0xb0, 0xa1));
  expect(source.encoding).toBe("CP949");
  expect(source.text).toBe("가");
  expect(encodeText(source, "가A")).toEqual(Uint8Array.of(0xb0, 0xa1, 65));
  expect(encodeText(source, "😀")).toBeUndefined();
  expect(encodeText(source, "😀", true)).toEqual(
    new TextEncoder().encode("😀"),
  );
});
test("ambiguous and incomplete byte sequences stay distinguishable", () => {
  expect(decodeText(Uint8Array.of(0, 1, 2)).ambiguous).toBe(true);
  expect(decodeText(Uint8Array.of(255)).encoding).toBe("unknown");
  expect(decodeText(Uint8Array.of(65, 0xea, 0xb0), true).text).toBe("A");
  expect(decodeText(new TextEncoder().encode("한글")).ambiguous).toBe(false);
});
