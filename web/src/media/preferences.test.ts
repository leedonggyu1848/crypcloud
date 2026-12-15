import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { preferredQuality, usePreferences } from "./preferences";

function SavedQuality() {
  return preferredQuality(usePreferences("account").value);
}

function saved(quality: string, mobile = "default") {
  vi.stubGlobal("localStorage", {
    getItem: (key: string) =>
      key === "crypcloud.video.account"
        ? JSON.stringify({ copies: true, quality, mobile })
        : null,
  });
  return renderToStaticMarkup(createElement(SavedQuality));
}

test("saved preferences retain string qualities and reject unknown heights", () => {
  for (const quality of ["original", "auto", "360", "720", "1080"])
    expect(saved(quality)).toBe(quality);
  expect(saved("480")).toBe("original");
  expect(saved("0")).toBe("original");
});

test("cellular overrides remain limited to auto and 360p", () => {
  vi.stubGlobal("navigator", { connection: { type: "cellular" } });
  expect(saved("1080")).toBe("1080");
  expect(saved("1080", "auto")).toBe("auto");
  expect(saved("1080", "360")).toBe("360");
  expect(saved("1080", "720")).toBe("original");
});
