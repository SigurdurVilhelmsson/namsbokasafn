// @ts-check
/**
 * §C307 A3: legible text in the segment editor. Reading text (the segment text, the edit box and its preview) is at
 * least 16 px; headings are in the sans font; the logo keeps its serif and its rust. The colours' contrast is pinned
 * as a property in lightThemeContrast.test.js; this spec checks what the browser actually draws.
 */
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');

async function openUnit(page) {
  await page.goto('/editor');
  await page.waitForLoadState('networkidle');
  await page.locator('#book-select').selectOption('efnafraedi-2e');
  const chapterSelect = page.locator('#chapter-select');
  await expect
    .poll(() => chapterSelect.locator('option').count(), { timeout: 10000 })
    .toBeGreaterThan(1);
  const firstCh = await chapterSelect
    .locator('option:not([value=""])')
    .first()
    .getAttribute('value');
  await chapterSelect.selectOption(firstCh);
  await page.locator('.module-card[data-module-id="m68667"]').click();
  await expect(page.locator('.segment-row').first()).toBeVisible({ timeout: 10000 });
}

/** @param {import('@playwright/test').Locator} loc */
const px = (loc) => loc.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
/** @param {import('@playwright/test').Locator} loc */
const family = (loc) => loc.evaluate((el) => getComputedStyle(el).fontFamily);

test.beforeEach(async ({ page }) => {
  await loginAs(page, 'admin');
});

test('the segment text, in both columns, is at least 16 px', async ({ page }) => {
  await openUnit(page);
  const row = page.locator('.segment-row').first();
  // Polled: two background loads redraw the rows after a unit is drawn, which can detach a row between reads.
  await expect.poll(() => px(row.locator('.col-en .segment-content'))).toBeGreaterThanOrEqual(16);
  await expect.poll(() => px(row.locator('.col-is .segment-content'))).toBeGreaterThanOrEqual(16);
});

test('the edit box and its preview are at least 16 px', async ({ page }) => {
  await openUnit(page);
  const row = page.locator('.segment-row').first();
  await pressInRow(row.locator('.btn-edit'));
  const panel = row.locator('.edit-panel.active');
  await expect(panel.locator('textarea')).toBeVisible({ timeout: 5000 });
  await expect.poll(() => px(panel.locator('textarea'))).toBeGreaterThanOrEqual(16);
  await expect.poll(() => px(panel.locator('.preview-panel'))).toBeGreaterThanOrEqual(16);
});

test('control: small print stays small, so the check is not of the whole page', async ({
  page,
}) => {
  await openUnit(page);
  await expect
    .poll(() => px(page.locator('.segment-row .segment-type-badge').first()))
    .toBeLessThan(16);
});

test('headings are in the sans font, and the logo keeps its serif', async ({ page }) => {
  await openUnit(page);
  const body = await family(page.locator('body'));
  await expect.poll(() => family(page.locator('h2').first())).toBe(body);
  await expect.poll(() => family(page.locator('.sidebar-logo h1'))).toMatch(/^"?Libre Baskerville/);
});

/** The first box-shadow's colour as [r, g, b], whether the browser writes it as rgba() or as color(srgb …). */
/** @param {import('@playwright/test').Locator} loc */
const shadowRgb = (loc) =>
  loc.evaluate((el) => {
    const s = getComputedStyle(el).boxShadow;
    const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(s);
    if (m) return [m[1], m[2], m[3]].map((x) => Math.round(Number(x)));
    const c = /color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(s);
    return c ? [c[1], c[2], c[3]].map((x) => Math.round(Number(x) * 255)) : s;
  });

/** The page's --accent as [r, g, b]. */
/** @param {import('@playwright/test').Page} page */
const accentRgb = (page) =>
  page.evaluate(() => {
    const v = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
    return [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16));
  });

// The ring is keyed on the theme's own accent, not on a hex value, so the accent can still change. The dark theme is
// the control: its ring was always its accent, so it passes before and after, and it reads the other colour syntax.
for (const scheme of /** @type {const} */ (['light', 'dark'])) {
  test(`the edit box's focus ring is the theme's accent (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openUnit(page);
    const row = page.locator('.segment-row').first();
    await pressInRow(row.locator('.btn-edit'));
    const box = row.locator('.edit-panel.active textarea');
    await expect(box).toBeVisible({ timeout: 5000 });
    await box.focus();
    const accent = await accentRgb(page);
    await expect.poll(() => shadowRgb(box)).toEqual(accent);
  });
}
