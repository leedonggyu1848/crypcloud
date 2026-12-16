import type { Page } from "@playwright/test";

export function holdRequest(page: Page, url: string) {
  // A seek can abort the first read. Hold replacements until release, too.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return new Promise<() => void>((resolve, reject) => {
    page
      .route(url, async (route) => {
        resolve(release);
        await gate;
        await route.continue();
      })
      .catch(reject);
  });
}
