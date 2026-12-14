export type TextSource = {
  text: string;
  encoding: "UTF-8" | "CP949" | "unknown";
  bom: boolean;
  ambiguous: boolean;
};

function decode(bytes: Uint8Array, encoding: string, stream: boolean) {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes, { stream });
  } catch {
    return undefined;
  }
}

function hasBom(bytes: Uint8Array) {
  return bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191;
}
export function decodeText(bytes: Uint8Array, truncated = false): TextSource {
  const bom = hasBom(bytes);
  const utf = decode(bytes, "utf-8", truncated);
  const korean =
    utf === undefined && !bom ? decode(bytes, "euc-kr", truncated) : undefined;
  const text =
    utf ?? korean ?? new TextDecoder().decode(bytes, { stream: truncated });
  return {
    text,
    bom,
    encoding:
      utf !== undefined ? "UTF-8" : korean !== undefined ? "CP949" : "unknown",
    ambiguous: isBinary(text) || utf === undefined,
  };
}

function isBinary(text: string) {
  let controls = 0;
  for (const char of text) {
    const code = char.charCodeAt(0);
    if (code === 0) return true;
    if (code < 9 || (code > 13 && code < 32) || (code >= 127 && code < 160))
      controls++;
  }
  return controls > text.length * 0.01;
}

// The browser's EUC-KR decoder implements Windows-949. Build its inverse
// only when saving Korean legacy text, without loading an encoding bundle.
function koreanTable() {
  const decoder = new TextDecoder("euc-kr");
  const map = new Map<string, number>();
  const pair = new Uint8Array(2);
  for (let lead = 0x81; lead <= 0xfe; lead++) {
    pair[0] = lead;
    for (let trail = 0x41; trail <= 0xfe; trail++) {
      pair[1] = trail;
      const char = decoder.decode(pair);
      if (char.length === 1 && char !== "�" && !map.has(char))
        map.set(char, lead * 256 + trail);
    }
  }
  return map;
}
let korean: Map<string, number> | undefined;
function encodeKorean(text: string) {
  korean ??= koreanTable();
  const result = new Uint8Array(text.length * 2);
  let size = 0;
  for (const char of text) {
    const code = char.charCodeAt(0);
    if (code < 128) result[size++] = code;
    else {
      const pair = korean.get(char);
      if (pair === undefined) return undefined;
      result[size++] = pair >> 8;
      result[size++] = pair & 255;
    }
  }
  return result.slice(0, size);
}

export function normalized(text: string) {
  return text.replace(/\r\n?/g, "\n");
}
export function encodeText(source: TextSource, draft: string, utf8 = false) {
  let text = normalized(draft);
  if (source.text.endsWith("\n")) {
    if (!text.endsWith("\n")) text += "\n";
  } else text = text.replace(/\n+$/, "");
  if (source.text.includes("\r\n")) text = text.replaceAll("\n", "\r\n");
  if (source.encoding === "CP949" && !utf8) return encodeKorean(text);
  return new TextEncoder().encode((source.bom ? "\ufeff" : "") + text);
}
