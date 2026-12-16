import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { parseMarkdown } from "./markdownAst";
import MarkdownPreview from "./MarkdownPreview";
import {
  classifyImageUrl,
  classifyLinkUrl,
  DATA_IMAGE_LIMIT,
  slugifyHeading,
} from "./markdownSanitize";

test("classifies external, anchor, relative, and dangerous link URLs", () => {
  expect(classifyLinkUrl("https://example.com/docs")).toEqual({
    kind: "external",
    href: "https://example.com/docs",
  });
  expect(classifyLinkUrl("http://example.org")).toEqual({
    kind: "external",
    href: "http://example.org/",
  });
  expect(classifyLinkUrl("mailto:user@example.com")).toEqual({
    kind: "external",
    href: "mailto:user@example.com",
  });
  expect(classifyLinkUrl("#설치-방법")).toEqual({
    kind: "anchor",
    target: "설치-방법",
  });

  const blocked = [
    "",
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    " \tjava\nscript:alert(1)",
    "vbscript:msgbox(1)",
    "data:text/html,<script>alert(1)</script>",
    "blob:https://example.com/id",
    "file:///etc/passwd",
    "./sibling.md",
    "../parent.md",
    "/api/session",
    "//evil.example/path",
  ];
  for (const url of blocked) {
    expect(classifyLinkUrl(url), url).toEqual({ kind: "blocked" });
  }
});

test("defers external images, bounds safe data URIs, and blocks SVG/unsafe images", () => {
  expect(classifyImageUrl("https://cdn.example.com/photo.png")).toEqual({
    kind: "external",
    src: "https://cdn.example.com/photo.png",
    host: "cdn.example.com",
  });

  const smallPng = "data:image/png;base64,iVBORw0KGgo=";
  expect(classifyImageUrl(smallPng)).toEqual({ kind: "data", src: smallPng });

  const hugePng = `data:image/png;base64,${"A".repeat(DATA_IMAGE_LIMIT + 16)}`;
  expect(classifyImageUrl(hugePng)).toEqual({ kind: "oversized" });

  expect(
    classifyImageUrl("data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+"),
  ).toEqual({ kind: "blocked" });
  expect(classifyImageUrl("javascript:alert(1)")).toEqual({ kind: "blocked" });
  expect(classifyImageUrl("./local.png")).toEqual({ kind: "blocked" });
  expect(classifyImageUrl("http://external.invalid/image.png")).toEqual({
    kind: "blocked",
  });
});

test("parses GFM headings, duplicate slugs, and footnotes", () => {
  const md = [
    "# 개요",
    "## 개요",
    "본문[^note]",
    "",
    "[^note]: 각주 내용",
  ].join("\n");
  const parsed = parseMarkdown(md);
  expect(parsed.headings.map((h) => h.id)).toEqual(["개요", "개요-2"]);
  expect(parsed.footnotes).toHaveLength(1);
  expect(parsed.footnotes[0]?.number).toBe(1);
  expect(slugifyHeading("Hello, World! 2026")).toBe("hello-world-2026");
});

test("renders GFM features and strips XSS vectors and auto-loaded external images", () => {
  const md = [
    "# 제목 1",
    "",
    "## 제목 2",
    "",
    "~~취소선~~과 https://example.com 그리고 [안전](https://ok.test) [위험](javascript:alert(1)) [상대](./a.md)[^1]",
    "",
    "<script>window.__xss = 1</script>",
    '<img src="x" onerror="window.__xss = 2">',
    '<iframe src="https://evil.example"></iframe>',
    "<style>body { display: none }</style>",
    "",
    "- [x] 완료됨",
    "- [ ] 진행중",
    "",
    "| 이름 | 값 |",
    "| :--- | ---: |",
    "| alpha | 42 |",
    "",
    "![외부](https://tracker.example/pixel.png)",
    "![내장](data:image/png;base64,iVBORw0KGgo=)",
    "![위험SVG](data:image/svg+xml;base64,PHN2Zz4=)",
    "",
    "[ref-bad][bad]",
    "",
    "[bad]: javascript:alert(3)",
    "[^1]: 설명 각주",
  ].join("\n");

  const html = renderToStaticMarkup(
    createElement(MarkdownPreview, { text: md, truncated: false }),
  );

  // GFM elements and TOC
  expect(html).toContain('aria-label="목차"');
  expect(html).toContain("<del>취소선</del>");
  expect(html).toContain("<table");
  expect(html).toContain('type="checkbox"');
  expect(html).toContain('aria-label="각주"');

  // External link attributes
  expect(html).toContain('href="https://ok.test/"');
  expect(html).toContain('target="_blank"');
  expect(html).toContain('rel="noopener noreferrer"');

  // XSS payloads stripped completely
  expect(html).not.toContain("<script");
  expect(html).not.toContain("<iframe");
  expect(html).not.toContain("<style");
  expect(html).not.toContain("onerror");
  expect(html).not.toContain("javascript:");
  expect(html).not.toContain("data:image/svg+xml");

  // External image is not rendered as <img> before explicit user click
  expect(html).not.toContain('src="https://tracker.example/pixel.png"');
  expect(html).toContain("이미지 불러오기");

  // Safe inline data image renders directly
  expect(html).toContain('src="data:image/png;base64,iVBORw0KGgo="');
});

test("assigns distinct anchors even when titles contain numeric suffixes", () => {
  const parsed = parseMarkdown("# Foo\n# Foo\n# Foo-2\n# Foo");
  expect(parsed.headings.map((h) => h.id)).toEqual([
    "foo",
    "foo-2",
    "foo-2-2",
    "foo-3",
  ]);
});
test("avoids large Markdown trees and bounds the number of source lines", () => {
  const html = renderToStaticMarkup(
    createElement(MarkdownPreview, {
      text: "- task\n".repeat(12000),
      truncated: false,
    }),
  );
  expect(html).toContain('data-format="md"');
  expect(html).toContain('data-line="500"');
  expect(html).not.toContain('data-line="501"');
});
