import type { Page } from "@playwright/test";
export function indexFixture(
  vaultId: string,
  folders: unknown[],
  files: unknown[] = [],
) {
  return {
    vaultId,
    folders,
    files,
    boundary: "1",
    next: null,
    removedFiles: [],
    removedFolders: [],
  };
}

export function mockIndex(page: Page, vaultId: string, files: unknown[]) {
  return page.route("**/api/search-index*", (route) =>
    route.fulfill({
      json: indexFixture(
        vaultId,
        [],
        new URL(route.request().url()).searchParams.has("directories")
          ? []
          : files,
      ),
    }),
  );
}
