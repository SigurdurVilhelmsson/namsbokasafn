// @ts-check
/**
 * §C307 A8: the page's structure, as a screen reader meets it (A3-7 (1), (2) and (6), ruled 2026-12-21).
 *
 * - One main landmark. Each view carries `<main class="page-content">`, but layout.js puts its shell where that
 *   element was, so the page's content must sit in a `main` the shell builds. It holds the page's own content and
 *   not the menu.
 * - Headings never skip a level. The panels under a unit's title (Yfirlit yfirlesara, Ferill, Forskoðun, Vista
 *   samþykkt í skrár) are its sections. Which of them a reader sees depends on the role, so both roles are checked.
 * - The pipeline panel's track list is named by its label.
 */
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');

/** @param {import('@playwright/test').Page} page */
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
  await page.locator('.module-card[title^="m68667"]').click();
  await expect(page.locator('.segment-row').first()).toBeVisible({ timeout: 10000 });
  await expect(page.locator('#preview-panel')).toBeVisible();
}

/**
 * The visible headings, in document order, as [level, text].
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<[number, string][]>}
 */
const visibleHeadings = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')]
      .filter((h) => h.getClientRects().length > 0 && getComputedStyle(h).visibility !== 'hidden')
      .map(
        (h) =>
          /** @type {[number, string]} */ ([
            Number(h.tagName[1]),
            h.textContent.trim().replace(/\s+/g, ' '),
          ])
      )
  );

/** The unit's sections: the panels under its title. */
const PANELS = ['Yfirlit yfirlesara', 'Ferill', 'Forskoðun', 'Vista samþykkt í skrár'];

/**
 * The level of each visible panel heading, in document order.
 * @param {[number, string][]} hs
 */
const panelLevels = (hs) =>
  hs.filter(([, t]) => PANELS.some((p) => t.startsWith(p))).map(([level]) => level);

/** @param {import('@playwright/test').Page} page */
const titleLevel = (page) => page.locator('#module-title').evaluate((h) => Number(h.tagName[1]));

/**
 * Each heading whose level is more than one below the heading before it.
 * @param {[number, string][]} hs
 */
const skips = (hs) =>
  hs
    .slice(1)
    .flatMap(([level, text], i) =>
      level > hs[i][0] + 1 ? [`h${hs[i][0]} → h${level} ${text}`] : []
    );

for (const path of ['/editor', '/', '/terminology']) {
  test(`${path}: one main landmark, holding the page's content and not the menu`, async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    await page.goto(path);
    // The layout has run: the menu is drawn. Before it runs, the view's own <main> is still in the page.
    await expect(page.locator('#app-sidebar')).toBeVisible();
    const main = page.getByRole('main');
    await expect(main).toHaveCount(1);
    await expect(main).toHaveAttribute('id', 'main-content');
    await expect(main.locator('#app-sidebar')).toHaveCount(0);
    await expect(main.locator('.topbar')).toHaveCount(0);
    if (path === '/editor') {
      await expect(main.locator('#module-selector')).toHaveCount(1);
      await expect(main.locator('#editor-container')).toHaveCount(1);
    }
  });
}

test('a head editor with a unit open: headings never skip a level', async ({ page }) => {
  await loginAs(page, 'admin');
  await openUnit(page);
  await expect(page.locator('#review-summary-panel')).toBeVisible();
  const hs = await visibleHeadings(page);
  expect(skips(hs)).toEqual([]);
  // A head editor sees all four panels. Each is a section of the unit, one level below its title, so
  // a panel put back a level lower fails here even where it skips nothing (h3 → h4 is a legal step).
  const sub = (await titleLevel(page)) + 1;
  expect(panelLevels(hs)).toEqual([sub, sub, sub, sub]);
});

test('an editor with a unit open: headings never skip a level', async ({ page }) => {
  await loginAs(page, 'editor');
  await openUnit(page);
  const hs = await visibleHeadings(page);
  expect(skips(hs)).toEqual([]);
  // An editor sees Forskoðun alone of the four, one level below the unit's title.
  expect(panelLevels(hs)).toEqual([(await titleLevel(page)) + 1]);
  expect(hs.map(([, t]) => t)).toContain('Forskoðun');
});

test("the pipeline panel's track list is named by its label", async ({ page }) => {
  await loginAs(page, 'admin');
  await openUnit(page);
  await expect(page.locator('#pipeline-panel')).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Rás:', exact: true })).toHaveId(
    'pipeline-track'
  );
});
