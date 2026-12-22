// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');

/**
 * §C307 B6: the menu names what a teacher does ([USER], 2026-12-22). The segment editor is "Þýðingar", "Yfirlestrar"
 * is for those who decide on edits, and the theme switch stands in Um mig.
 *
 * READ-ONLY. The menu starts with its role-dependent parts hidden, so each test first waits for "Um mig", which the
 * same function shows once the role is known: before that, "hidden" would say nothing.
 */
/** @param {import('@playwright/test').Page} page */
const roleApplied = (page) => expect(page.locator('#nav-profile')).toBeVisible();
/** @param {import('@playwright/test').Page} page */
const reviews = (page) => page.locator('#app-sidebar a[href="/editor?view=reviews"]');
/** @param {import('@playwright/test').Page} page */
const theme = (page) => page.locator('html').getAttribute('data-theme');

test.describe('"Yfirlestrar"', () => {
  test('an editor has neither the link nor its heading', async ({ page }) => {
    await loginAs(page, 'editor');
    await page.goto('/');
    await roleApplied(page);
    await expect(reviews(page)).toHaveCount(1);
    await expect(reviews(page)).toBeHidden();
    await expect(page.locator('#sidebar-section-review')).toBeHidden();
  });

  test('a head editor has it', async ({ page }) => {
    await loginAs(page, 'head-editor');
    await page.goto('/');
    await roleApplied(page);
    await expect(reviews(page)).toBeVisible();
  });

  test('an admin who looks as an editor does not see it, and does again afterwards', async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    await page.goto('/');
    await expect(reviews(page)).toBeVisible();
    await page.locator('#role-preview-select').selectOption('editor');
    await expect(reviews(page)).toBeHidden();
    await page.locator('#role-preview-select').selectOption('');
    await expect(reviews(page)).toBeVisible();
  });
});

test.describe('"Þýðingar"', () => {
  test('the menu, the page and the browser tab give the segment editor one name', async ({
    page,
  }) => {
    await loginAs(page, 'editor');
    await page.goto('/editor');
    await expect(page.locator('#app-sidebar a[href="/editor"]')).toHaveText(/^\s*Þýðingar\s*$/);
    await expect(page.locator('#topbar-title')).toHaveText('Þýðingar');
    await expect(page).toHaveTitle('Þýðingar - Námsbókasafn');
  });

  test('the top bar says it again when a unit is left', async ({ page }) => {
    await loginAs(page, 'admin');
    await page.goto('/editor?book=__e2e-fixture__&chapter=1&module=m68664');
    await expect(page.locator('.segment-row').first()).toBeVisible({ timeout: 15000 });
    await expect(page.locator('#topbar-title')).not.toHaveText('Þýðingar');
    await page.locator('#btn-back').click();
    await expect(page.locator('#topbar-title')).toHaveText('Þýðingar');
  });

  test('the page for a wrong address uses the same name', async ({ page }) => {
    await loginAs(page, 'editor');
    await page.goto('/engin-slik-sida');
    await expect(page.locator('a[href="/editor"]')).toHaveText('Þýðingar');
  });
});

test.describe('the theme switch', () => {
  test.use({ colorScheme: 'light' });

  test('is not in the menu', async ({ page }) => {
    await loginAs(page, 'editor');
    await page.goto('/profile');
    await roleApplied(page);
    await expect(page.locator('.theme-toggle')).toHaveCount(1); // the control: the page has one, elsewhere
    await expect(page.locator('#app-sidebar .theme-toggle')).toHaveCount(0);
  });

  test('is in Um mig, and its name says what a press does', async ({ page }) => {
    await loginAs(page, 'editor');
    await page.goto('/profile');
    await page.getByRole('button', { name: 'Skipta í dökkt útlit', exact: true }).click();
    expect(await theme(page)).toBe('dark');
    await page.getByRole('button', { name: 'Skipta í ljóst útlit', exact: true }).click();
    expect(await theme(page)).toBe('light');
  });

  test('a guest has it too', async ({ page }) => {
    await loginAs(page, 'viewer');
    await page.goto('/profile');
    await expect(page.getByRole('heading', { name: 'Þú ert gestur' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Skipta í dökkt útlit' })).toBeVisible();
  });

  for (const path of ['/', '/editor', '/progress', '/terminology']) {
    test(`the choice holds on ${path}`, async ({ page }) => {
      await loginAs(page, 'editor');
      await page.goto('/profile');
      await page.locator('.theme-toggle').click();
      await page.goto(path);
      await roleApplied(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    });
  }
});
