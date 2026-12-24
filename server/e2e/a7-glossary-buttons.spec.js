// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');

/**
 * §C307 A6 (b) and A7: Orðasafn's export and import buttons. Each arrow points the way the data goes, and import is
 * shown only to those who may import. The notice's wording is pinned in terminology-read-only.spec.js.
 *
 * READ-ONLY. A hidden button proves nothing until the role is known, so each test first waits for "Um mig", which the
 * same function of layout.js shows once it is.
 */
/** @param {import('@playwright/test').Page} page */
const roleApplied = (page) => expect(page.locator('#nav-profile')).toBeVisible();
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

test.describe('who sees the import button', () => {
  for (const role of /** @type {const} */ (['viewer', 'editor'])) {
    test(`${role}: export, but not import`, async ({ page }) => {
      await loginAs(page, role);
      await page.goto('/terminology');
      await roleApplied(page);
      await expect(button(page, 'Flytja út CSV')).toBeVisible();
      await expect(button(page, 'Flytja inn')).toHaveCount(1);
      await expect(button(page, 'Flytja inn')).toBeHidden();
    });
  }

  for (const role of /** @type {const} */ (['head-editor', 'admin'])) {
    test(`${role}: both, and import opens its dialog`, async ({ page }) => {
      await loginAs(page, role);
      await page.goto('/terminology');
      await expect(button(page, 'Flytja út CSV')).toBeVisible();
      await button(page, 'Flytja inn').click();
      await expect(page.locator('#import-modal')).toBeVisible();
    });
  }

  test('an admin who looks as an editor does not see it, and does again afterwards', async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    await page.goto('/terminology');
    await expect(button(page, 'Flytja inn')).toBeVisible();
    await page.locator('#role-preview-select').selectOption('editor');
    await expect(button(page, 'Flytja inn')).toBeHidden();
    await page.locator('#role-preview-select').selectOption('');
    await expect(button(page, 'Flytja inn')).toBeVisible();
  });
});

// What the notice says about each role is what the server does. Green before A7 too: it guards the notice.
test('the server lets everyone export, and refuses an editor on every import route', async ({
  page,
}) => {
  await loginAs(page, 'viewer');
  expect((await page.request.get('/api/terminology/export?format=csv')).status()).toBe(200);
  await loginAs(page, 'editor');
  for (const kind of ['csv', 'excel', 'glossary', 'key-terms', 'existing-glossary']) {
    const res = await page.request.post(`/api/terminology/import/${kind}`);
    expect(res.status(), kind).toBe(403);
  }
});
