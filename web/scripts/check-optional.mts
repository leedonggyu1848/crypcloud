import { cpSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { build, preview } from "vite";
import { chromium, expect } from "@playwright/test";

// Compile a real copy so both static and glob imports see the same empty set.
function copyBase(root: string) {
  for (const file of [
    "index.html",
    "package.json",
    "tsconfig.app.json",
    "tsconfig.base.json",
    "vite.config.ts",
    "src",
  ]) {
    cpSync(file, join(root, file), {
      recursive: true,
      filter: (path) => resolve(path) !== resolve("src/library/features"),
    });
  }
  symlinkSync(resolve("node_modules"), join(root, "node_modules"), "junction");
  execFileSync(
    resolve("node_modules/.bin/tsc"),
    ["--project", "tsconfig.app.json"],
    { cwd: root, stdio: "inherit" },
  );
}

async function browse(origin: string) {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage();
    const accountId = crypto.randomUUID(),
      vaultId = crypto.randomUUID();
    const folder = {
      id: crypto.randomUUID(),
      parentId: null,
      name: "Archive",
      revision: 1,
      trashed: false,
    };
    const folders = [folder];
    const file = {
      id: crypto.randomUUID(),
      version: crypto.randomUUID(),
      folderId: folder.id,
      name: "note.txt",
      revision: 1,
      modified: new Date().toISOString(),
      size: 0,
      mode: "PLAIN",
      mime: "text/plain",
      thumbnail: false,
      trashed: null,
      playback: null,
      favorite: false,
    };
    await page.route("**/api/**", (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/session")
        return route.fulfill({
          json: { username: "viewer", accountId, csrf: "mock" },
        });
      if (url.pathname === "/api/search-index")
        return route.fulfill({
          json: {
            vaultId,
            boundary: "1",
            next: null,
            folders: url.searchParams.has("since") ? [] : folders,
            files: [],
            removedFolders: [],
            removedFiles: [],
          },
        });
      if (url.pathname === "/api/library")
        return route.fulfill({
          json: {
            vaultId,
            keyCheck: null,
            folders,
            files: url.searchParams.get("folder") === folder.id ? [file] : [],
            used: 0,
            limit: 100,
          },
        });
      return route.abort();
    });
    await page.goto(origin);
    await page
      .getByRole("button", { name: "Archive", exact: true })
      .click({ timeout: 10000 });
    await expect(page.getByRole("button", { name: "note.txt" })).toBeVisible();
    await expect(page.locator(".search,.upload,.search-controls")).toHaveCount(
      0,
    );
    await page.getByRole("button", { name: "내 저장소", exact: true }).click();
    await expect(page.locator(".dirs")).toContainText("Archive");
  } finally {
    await browser.close();
  }
}

const root = mkdtempSync(join(tmpdir(), "crypcloud-base-"));
try {
  copyBase(root);
  await build({ root, logLevel: "error" });
  const server = await preview({
    root,
    preview: { host: "127.0.0.1", port: 0 },
  });
  try {
    const origin = server.resolvedUrls?.local[0];
    if (!origin) throw Error("No preview URL");
    await browse(origin);
  } finally {
    await server.close();
  }
} finally {
  rmSync(root, { recursive: true });
}
