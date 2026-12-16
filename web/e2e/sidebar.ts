import { expect, type Locator, type Page } from "@playwright/test";

async function transition(
  container: Locator,
  button: string,
  property: string,
) {
  const animated = await container.evaluate(
    async (element, action) => {
      element.querySelector<HTMLButtonElement>(action.button)!.click();
      await Promise.resolve();
      const motion = element
        .getAnimations({ subtree: true })
        .find(
          (animation) =>
            animation instanceof CSSTransition &&
            animation.transitionProperty === action.property,
        );
      await motion?.finished;
      return !!motion;
    },
    { button, property },
  );
  expect(animated).toBe(true);
}

export async function verifySidebarMotion(page: Page) {
  // This width crosses the three/four column boundary during the transition.
  await page.setViewportSize({ width: 1210, height: 710 });
  await page.getByTitle("격자 보기").click();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const last = page.getByText("row-404.txt", { exact: true });
  await expect(last).toBeInViewport();
  const columns = () =>
    page
      .locator(".cards")
      .evaluate(
        (el) => getComputedStyle(el).gridTemplateColumns.split(" ").length,
      );
  expect(await columns()).toBe(3);
  for (const expected of [4, 3]) {
    await transition(
      page.locator(".workspace"),
      ".sidebar-toggle",
      "grid-template-columns",
    );
    expect(await columns()).toBe(expected);
    await expect(last).toBeInViewport();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }

  const menu = page.locator("aside nav");
  await transition(menu, '[aria-label="문서"]', "transform");
  const distance = await menu.evaluate((nav) => {
    const marker = getComputedStyle(nav, "::before");
    const target = nav
      .querySelector('[aria-current="page"]')!
      .getBoundingClientRect();
    return (
      new DOMMatrix(marker.transform).m42 +
      nav.getBoundingClientRect().top -
      target.top
    );
  });
  expect(Math.abs(distance)).toBeLessThan(1);
}
