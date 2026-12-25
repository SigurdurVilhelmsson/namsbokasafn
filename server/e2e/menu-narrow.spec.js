// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');

/**
 * From 1024 to 1279 px the menu is a strip of icons, 56 px wide, which opens over the page (common.css). The words did not
 * fit the strip and were cut in the middle ("found, not B1's", §C307 B1). They are now hidden while it is closed, not cut,
 * and it opens for the keyboard as it does for the mouse. Reads only.
 */

/**
 * The menu's texts that are drawn and do not fit inside it.
 * @param {import('@playwright/test').Page} page
 */
const cutTexts = (page) =>
  page.locator('#app-sidebar').evaluate((menu) => {
    const edge = menu.getBoundingClientRect().right;
    const walker = document.createTreeWalker(menu, NodeFilter.SHOW_TEXT);
    /** @type {string[]} */
    const cut = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const text = (node.nodeValue || '').trim();
      const parent = node.parentElement;
      if (!text || !parent || parent.closest('option')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      const drawn =
        box.width > 0 &&
        parent.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      if (drawn && box.right > edge) cut.push(text);
    }
    return cut;
  });

/** @param {import('@playwright/test').Page} page */
const width = async (page) =>
  /** @type {{width: number}} */ (await page.locator('#app-sidebar').boundingBox()).width;

for (const size of [1024, 1100, 1279]) {
  test(`at ${size} px the closed menu shows icons and no cut words`, async ({ page }) => {
    await page.setViewportSize({ width: size, height: 800 });
    await loginAs(page, 'admin');
    await page.goto('/editor');
    await expect(page.locator('#nav-admin')).toBeVisible();
    await page.mouse.move(size - 100, 400); // off the menu
    await expect.poll(() => width(page)).toBe(56);
    await expect.poll(() => cutTexts(page)).toEqual([]);
    await expect(page.locator('#role-preview-wrapper')).toHaveCSS('opacity', '0'); // its box shows an option's text
    // The icons are there, whole.
    const icons = await page.locator('#app-sidebar .nav-link:visible svg').evaluateAll((all) =>
      all.map((i) => {
        const box = i.getBoundingClientRect();
        return { width: box.width, inside: box.left >= 0 && box.right <= 56 };
      })
    );
    expect(icons.length).toBeGreaterThan(5);
    // A flex item shrinks to nothing unless told not to, and a width of 0 fits everywhere.
    expect(icons).toEqual(icons.map(() => ({ width: 18, inside: true })));
    // A link keeps its name for a screen reader.
    await expect(page.getByRole('link', { name: 'Framvinda', exact: true })).toHaveCount(1);
  });
}

test('the closed menu opens under the mouse, with every word whole', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await loginAs(page, 'admin');
  await page.goto('/editor');
  await expect(page.locator('#nav-admin')).toBeVisible();
  await page.mouse.move(20, 300);
  await expect.poll(() => width(page)).toBe(240);
  await expect.poll(() => cutTexts(page)).toEqual([]);
  await expect(page.locator('#app-sidebar .nav-link span').first()).toHaveCSS('opacity', '1');
  await expect(page.locator('#app-sidebar .sidebar-logo h1')).toHaveCSS('opacity', '1');
});

test('the closed menu opens for the keyboard too', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await loginAs(page, 'admin');
  await page.goto('/editor');
  await expect(page.locator('#nav-admin')).toBeVisible();
  await page.mouse.move(1000, 400);
  await expect.poll(() => width(page)).toBe(56);
  await page.locator('#app-sidebar .nav-link').first().focus();
  await expect.poll(() => width(page)).toBe(240);
  await expect(page.locator('#app-sidebar .nav-link span').first()).toHaveCSS('opacity', '1');
});

test('a role chosen with the mouse does not hold the menu open', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await loginAs(page, 'admin');
  await page.goto('/editor');
  await expect(page.locator('#nav-admin')).toBeVisible();
  await page.mouse.move(20, 300);
  await expect.poll(() => width(page)).toBe(240);
  const box = page.locator('#role-preview-select');
  await box.click();
  await expect(box).toBeFocused();
  await box.selectOption('editor');
  await page.mouse.move(1000, 400);
  await expect.poll(() => width(page)).toBe(56);
});

test('a role chosen with the keyboard keeps the focus in its box, and the menu open', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await loginAs(page, 'admin');
  await page.goto('/editor');
  await expect(page.locator('#nav-admin')).toBeVisible();
  await page.mouse.move(1000, 400);
  const box = page.locator('#role-preview-select');
  await box.focus();
  await page.keyboard.press('ArrowDown');
  await expect(box).toHaveValue('head-editor');
  await expect(box).toBeFocused();
  await expect.poll(() => width(page)).toBe(240);
});

test('below 1024 px the opened menu shows all its words without the mouse', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await loginAs(page, 'admin');
  await page.goto('/profile');
  await page.locator('#hamburger-btn').press('Enter');
  await expect(page.locator('#app-sidebar')).toHaveClass(/open/);
  await expect(page.locator('#nav-admin')).toBeVisible();
  for (const words of ['.nav-link span', '.sidebar-section-label', '.sidebar-logo h1']) {
    await expect(page.locator(`#app-sidebar ${words}`).first()).toHaveCSS('opacity', '1');
  }
  expect(await width(page)).toBe(240);
});

test('at 1280 px the whole menu stands open', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await loginAs(page, 'admin');
  await page.goto('/editor');
  await expect(page.locator('#nav-admin')).toBeVisible();
  await page.mouse.move(1000, 400);
  expect(await width(page)).toBe(240);
  expect(await cutTexts(page)).toEqual([]);
  await expect(page.locator('#app-sidebar .nav-link span').first()).toHaveCSS('opacity', '1');
});
