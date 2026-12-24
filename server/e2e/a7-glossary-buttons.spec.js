// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');

/**
 * §C307 A6 (b): Orðasafn's export and import buttons. Each arrow points the way the data goes.
 *
 * READ-ONLY.
 */
/** By text, not by role: a hidden button has no role to be found by.
 * @param {import('@playwright/test').Page} page @param {string} text */
const button = (page, text) => page.locator('.terms-header button', { hasText: text });

/** Which way an icon's arrow points: the middle point of its polyline is the tip.
 * @param {import('@playwright/test').Locator} btn */
const arrow = (btn) =>
  btn.locator('svg polyline').evaluate((el) => {
    const points = /** @type {SVGPolylineElement} */ (el).points;
    return points.getItem(1).y > points.getItem(0).y ? 'down' : 'up';
  });

test.describe('the arrows', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'head-editor');
    await page.goto('/terminology');
  });

  test('"Flytja út CSV" has the download arrow', async ({ page }) => {
    expect(await arrow(button(page, 'Flytja út CSV'))).toBe('down');
  });

  test('"Flytja inn" has the upload arrow, as the upload button in its dialog has', async ({
    page,
  }) => {
    expect(await arrow(page.locator('#upload-btn'))).toBe('up'); // the control
    expect(await arrow(button(page, 'Flytja inn'))).toBe('up');
  });
});
