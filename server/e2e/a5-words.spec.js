// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { openMenu } = require('./helpers/toolbar');

/**
 * §C307 A5: the editor speaks in a teacher's words. The confirm button is "Staðfesta" ([USER], 2026-12-22); its tooltip
 * still says what a press records. What a Fable-served unit says is in fable-flag.spec.js.
 *
 * READ-ONLY: nothing is saved or confirmed.
 */
const BOOK = '__e2e-fixture__';
const MODULE = 'm68664';
const CHAPTER_URL = `/editor?book=${BOOK}&chapter=1`;

/** @param {import('@playwright/test').Page} page */
async function openUnit(page) {
  await page.goto(`${CHAPTER_URL}&module=${MODULE}`);
  await expect(page.locator('#segments-body tr[data-segment-id]').first()).toBeVisible({
    timeout: 15000,
  });
}
/** @param {import('@playwright/test').Page} page */
const card = (page) => page.locator(`.module-card[data-module-id="${MODULE}"]`);

test('the confirm button says Staðfesta and nothing more; its tooltip says what is confirmed', async ({
  page,
}) => {
  await loginAs(page, 'admin');
  await openUnit(page);
  const accept = page.locator('#segments-body .btn-accept').first();
  await expect(accept).toHaveText(/^\s*✓ Staðfesta\s*$/);
  await expect(accept).toHaveAttribute(
    'title',
    'Staðfesta að vélþýðingin sé rétt eins og hún er (Ctrl+Shift+Enter)'
  );
});

test('the preview list names its versions without "MT"', async ({ page }) => {
  await loginAs(page, 'admin');
  await openUnit(page);
  await openMenu(page, 'preview');
  await expect(page.locator('#preview-track option')).toHaveText(['Vélþýðing', 'Bein þýðing']);
});

test('the unit line and the publishing list say "Vélþýðing", not "MT"', async ({ page }) => {
  await loginAs(page, 'admin');
  await openUnit(page);
  const line = page.locator('#module-meta');
  await expect(line).toHaveText(/ · Heimild: Vélþýðing$/);
  await expect(line).toHaveAttribute('title', /^Vélþýðing = óyfirfarin · /);
  await expect(page.locator('#pipeline-track option')).toHaveText([
    'Bein þýðing (faithful)',
    'Vélþýðing (mt-preview)',
    'Staðfærð (localized)',
  ]);
});

test('the search of earlier translations says what it searches', async ({ page }) => {
  await loginAs(page, 'admin');
  await openUnit(page);
  await openMenu(page, 'search');
  await expect(page.getByPlaceholder('Leita í fyrri þýðingum…', { exact: true })).toBeVisible();
});

test("the head editors' panel is named by what it holds", async ({ page }) => {
  await loginAs(page, 'admin');
  await openUnit(page);
  const panel = await openMenu(page, 'manage');
  await expect(
    panel.getByRole('heading', { name: 'Hugtök og endurtekningar', exact: true })
  ).toBeVisible();
});

test.describe("a unit's module id", () => {
  test('a head editor finds it on hover, not in the heading', async ({ page }) => {
    await loginAs(page, 'head-editor');
    await openUnit(page);
    const heading = page.locator('#module-title');
    await expect(heading).toHaveAttribute('title', MODULE);
    await expect(heading).not.toHaveText('');
    await expect(heading).not.toContainText(MODULE);
    await page.goto(CHAPTER_URL);
    await expect(card(page)).toHaveAttribute('title', `${MODULE} — Smelltu til að opna`);
  });

  test('an editor is not shown it', async ({ page }) => {
    await loginAs(page, 'editor');
    await page.goto(CHAPTER_URL);
    await expect(card(page)).toHaveAttribute('title', 'Smelltu til að opna');
    await openUnit(page);
    await expect(page.locator('#module-title')).not.toHaveText('');
    await expect(page.locator('#module-title')).not.toHaveAttribute('title', /./);
  });
});

test('the menu calls the localization page by its own name', async ({ page }) => {
  await loginAs(page, 'head-editor');
  await page.goto('/localization');
  const link = page.locator('#nav-localization');
  await expect(link).toBeVisible();
  await expect(link).toHaveText(/^\s*Staðfærsla\s*$/);
  await expect(page.locator('#topbar-title')).toHaveText('Staðfærsla');
  await expect(page.locator('.sidebar-logo .logo-sub')).toHaveText('Ritstjórn');
});

test('the localization page does not say "Pass 2"', async ({ page }) => {
  await loginAs(page, 'head-editor');
  await page.goto('/localization');
  await expect(
    page.getByRole('heading', { name: 'Velja einingu til staðfærslu', exact: true })
  ).toBeVisible();
  // textContent reads the hidden editing table's header as well.
  expect(await page.locator('main th.col-localized').textContent()).toBe('Staðfært');
});
