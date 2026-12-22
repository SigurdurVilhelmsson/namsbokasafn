// @ts-check
/**
 * §C307 A8: the page's structure, as a screen reader meets it (A3-7 (1), (2) and (6), ruled 2026-12-21).
 *
 * - One main landmark. Each view carries `<main class="page-content">`, but layout.js puts its shell where that
 *   element was, so the page's content must sit in a `main` the shell builds. It holds the page's own content and
 *   not the menu.
 * - Headings never skip a level. The panels under a unit's title (Hugtök og endurtekningar, Ferill, Forskoðun,
 *   Vista samþykkt í skrár) are its sections. Which of them a reader sees depends on the role, so both roles are checked.
 *   Since §C307 B1 they stand in the toolbar's menus, so each menu is opened.
 * - The pipeline panel's track list is named by its label.
 * - Heim (the home page): the menu's site name is the page's one h1, as on every page the layout draws, and
 *   the greeting under it is an h2, so the card headings (h3) below it skip nothing. Ruled 2026-12-21: the home
 *   page's headings are A8's. Every role sees the greeting and a card, so each role is checked.
 */
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { openMenu } = require('./helpers/toolbar');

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
  await page.locator('.module-card[data-module-id="m68667"]').click();
  await expect(page.locator('.segment-row').first()).toBeVisible({ timeout: 10000 });
  await expect(page.locator('#btn-tool-preview')).toBeVisible();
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
const PANELS = ['Hugtök og endurtekningar', 'Ferill', 'Forskoðun', 'Vista samþykkt í skrár'];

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
  expect(skips(await visibleHeadings(page))).toEqual([]); // with every menu closed
  await openMenu(page, 'manage');
  await expect(page.locator('#review-summary-panel')).toBeVisible();
  const hs = await visibleHeadings(page);
  expect(skips(hs)).toEqual([]);
  // A head editor sees all four panels, three of them here. Each is a section of the unit, one level below its title, so
  // a panel put back a level lower fails here even where it skips nothing (h3 → h4 is a legal step).
  const sub = (await titleLevel(page)) + 1;
  expect(panelLevels(hs)).toEqual([sub, sub, sub]);
  await openMenu(page, 'preview');
  expect(skips(await visibleHeadings(page))).toEqual([]);
  expect(panelLevels(await visibleHeadings(page))).toEqual([sub]);
});

test('an editor with a unit open: headings never skip a level', async ({ page }) => {
  await loginAs(page, 'editor');
  await openUnit(page);
  await openMenu(page, 'preview');
  const hs = await visibleHeadings(page);
  expect(skips(hs)).toEqual([]);
  // An editor sees Forskoðun alone of the four, one level below the unit's title.
  expect(panelLevels(hs)).toEqual([(await titleLevel(page)) + 1]);
  expect(hs.map(([, t]) => t)).toContain('Forskoðun');
});

/**
 * Heim's headings, read once the card has drawn its heading: while it says "Hleður…" there is no heading to skip to.
 * @param {import('@playwright/test').Page} page
 */
async function heimHeadings(page) {
  await expect(page.locator('#current-task-card').getByRole('heading')).toBeVisible({
    timeout: 10000,
  });
  const hs = await visibleHeadings(page);
  return {
    hs,
    h1s: hs.filter(([level]) => level === 1).map(([, t]) => t),
    greetingLevel: await page.locator('#greeting').evaluate((h) => Number(h.tagName[1])),
    siteNameH1s: await page.locator('#app-sidebar h1').count(),
  };
}

for (const role of /** @type {('admin' | 'editor' | 'viewer')[]} */ ([
  'admin',
  'editor',
  'viewer',
])) {
  test(`Heim, ${role}: the menu's site name is the one h1, the greeting an h2, and no level is skipped`, async ({
    page,
  }) => {
    await loginAs(page, role);
    await page.goto('/');
    // A head editor's own panels (Þarfnast skoðunar and the rest) are drawn below the greeting too.
    if (role === 'admin') await expect(page.locator('#admin-view')).toBeVisible();
    const { hs, h1s, greetingLevel, siteNameH1s } = await heimHeadings(page);
    expect(siteNameH1s).toBe(1);
    expect(h1s).toEqual(['Námsbókasafn']);
    expect(greetingLevel).toBe(2);
    expect(skips(hs)).toEqual([]);
  });
}

test("Heim, with a task waiting: the task's title sits one level below the greeting", async ({
  page,
}) => {
  await loginAs(page, 'editor');
  const task = {
    id: 1,
    type: 'changes_requested',
    kind: 'question',
    book: '__e2e-fixture__',
    bookLabel: 'E2E Fixture',
    chapter: 1,
    section: 'm68664',
    reviewedBy: 'Yfirlesari',
    notes: 'Nútíð eða þátíð?',
    excerpt: 'Efnið er vatn',
    editorUrl: '/segment-editor?book=__e2e-fixture__&chapter=1&module=m68664',
    priority: 1,
  };
  await page.route('**/api/my-work/today', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: { ...body, currentTask: task, upNext: [], allTasks: [task], needsAttention: [task] },
    });
  });
  await page.goto('/');
  await expect(page.locator('#current-task-card .task-title')).toBeVisible();
  const { hs, h1s, greetingLevel } = await heimHeadings(page);
  expect(h1s).toEqual(['Námsbókasafn']);
  expect(skips(hs)).toEqual([]);
  const titleLevel = await page
    .locator('#current-task-card .task-title')
    .evaluate((h) => Number(h.tagName[1]));
  expect(titleLevel).toBe(greetingLevel + 1);
});

test("the pipeline panel's track list is named by its label", async ({ page }) => {
  await loginAs(page, 'admin');
  await openUnit(page);
  await openMenu(page, 'manage');
  await expect(page.locator('#pipeline-panel')).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Rás:', exact: true })).toHaveId(
    'pipeline-track'
  );
});
