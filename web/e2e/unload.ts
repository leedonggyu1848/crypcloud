import { expect, type Page } from "@playwright/test";

export async function expectUnloadWarning(page: Page, expected: boolean) {
  const result = await page.evaluate(() => {
    let calls = 0;
    const event = new Event("beforeunload", { cancelable: true });
    event.preventDefault = () => {
      calls++;
      Event.prototype.preventDefault.call(event);
    };
    return { allowed: window.dispatchEvent(event), calls };
  });
  expect(result).toEqual({ allowed: !expected, calls: expected ? 1 : 0 });
}
