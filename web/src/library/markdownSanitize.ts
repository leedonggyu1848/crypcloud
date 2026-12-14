// Strict URL and image classification for Markdown preview (#65).

export const DATA_IMAGE_LIMIT = 256 * 1024;

export type LinkTarget =
  | { kind: "external"; href: string }
  | { kind: "anchor"; target: string }
  | { kind: "blocked" };

export type ImageTarget =
  | { kind: "data"; src: string }
  | { kind: "external"; src: string; host: string }
  | { kind: "oversized" }
  | { kind: "blocked" };

const ALLOWED_LINK_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);
const ALLOWED_IMAGE_PROTOCOLS = new Set(["http:", "https:"]);
const SAFE_DATA_IMAGE =
  /^data:image\/(png|jpeg|jpg|gif|webp|avif)(?:;[a-z0-9.+-]+=[a-z0-9.+-]+)*;base64,[A-Za-z0-9+/=\s]+$/i;

function stripControlChars(input: string): string {
  let out = "";
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code > 0x1f && code !== 0x7f) out += input[i];
  }
  return out.trim();
}

export function slugifyHeading(text: string): string {
  const slug = text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return slug || "section";
}

function parseUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/**
 * Classifies a Markdown link URL. Only external `http:`, `https:`, and `mailto:`
 * URLs become clickable links; same-document `#anchor` targets become in-view
 * scroll actions; relative links and dangerous schemes (`javascript:`, `data:`,
 * `vbscript:`, etc.) are blocked.
 */
export function classifyLinkUrl(raw: string | null | undefined): LinkTarget {
  const cleaned = stripControlChars(raw ?? "");
  if (!cleaned) return { kind: "blocked" };
  if (cleaned.startsWith("#")) {
    let decoded = cleaned.slice(1);
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      // Keep raw fragment if percent-encoding is malformed.
    }
    const target = slugifyHeading(decoded);
    return target ? { kind: "anchor", target } : { kind: "blocked" };
  }
  const parsed = parseUrl(cleaned);
  if (!parsed || !ALLOWED_LINK_PROTOCOLS.has(parsed.protocol)) {
    return { kind: "blocked" };
  }
  return { kind: "external", href: parsed.href };
}

/**
 * Classifies a Markdown image URL. Safe raster `data:` URIs within
 * `DATA_IMAGE_LIMIT` render inline; `http:`/`https:` URLs are deferred behind
 * explicit user consent; SVG data URIs, relative paths, and unsafe schemes are
 * blocked.
 */
export function classifyImageUrl(raw: string | null | undefined): ImageTarget {
  const cleaned = stripControlChars(raw ?? "");
  if (!cleaned) return { kind: "blocked" };
  if (/^data:/i.test(cleaned)) {
    if (!SAFE_DATA_IMAGE.test(cleaned)) return { kind: "blocked" };
    if (cleaned.length > DATA_IMAGE_LIMIT) return { kind: "oversized" };
    return { kind: "data", src: cleaned };
  }
  const parsed = parseUrl(cleaned);
  if (!parsed || !ALLOWED_IMAGE_PROTOCOLS.has(parsed.protocol)) {
    return { kind: "blocked" };
  }
  return { kind: "external", src: parsed.href, host: parsed.host };
}
