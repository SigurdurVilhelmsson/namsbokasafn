// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');
const { setFilter } = require('./helpers/toolbar');

/**
 * §C307 IR-25: "Til baka" from a unit opened in "Yfirlestrar" goes back to that list, fetched again. A unit opened any
 * other way goes back to its chapter's units, and what "Yfirlestrar" put on the page does not stay over the next unit.
 *
 * READ-ONLY. The list is a stub that names a real unit of the fixture book; the unit is the server's own.
 */
const BOOK = '__e2e-fixture__';
const UNIT = 'm68664';
const OTHER = 'm68663';
const REVIEW_URL = `/editor?book=${BOOK}&chapter=1&module=${UNIT}&view=reviews`;

/** @typedef {import('@playwright/test').Page} Page */
/** @param {Page} page */
const list = (page) => page.locator('#review-list');
/** @param {Page} page */
const banner = (page) => page.locator('#review-mode-banner');
/** @param {Page} page */
const units = (page) => page.locator('#modules-container .module-card');
/** @param {Page} page */
const filter = (page) => page.locator('#filter-status');
/** @param {Page} page @param {string} id */
const card = (page, id) => page.locator(`.module-card[data-module-id="${id}"]`);
/** @param {Page} page */
const unitIsOpen = (page) =>
  expect(page.locator('#editor-container')).toBeVisible({ timeout: 15000 });
/** The page's own address. @param {Page} page */
const address = (page) => page.evaluate(() => window.location.pathname + window.location.search);

/**
 * Answer the list: the unit waits in the first answer, and in later ones what `later` says.
 * @param {Page} page
 * @param {string} [later] the unit's name in every later answer
 */
async function stubList(page, later = 'Eftir yfirlestur') {
  const asked = { count: 0 };
  await page.route('**/api/segment-editor/review-list', (route) => {
    asked.count += 1;
    return route.fulfill({
      json: {
        modules: [
          {
            book: BOOK,
            bookLabel: 'E2E Fixture',
            chapter: 1,
            moduleId: UNIT,
            name: asked.count === 1 ? 'Fyrir yfirlestur' : later,
            pendingCount: 1,
            oldestAt: '2026-12-22 10:00:00',
            url: REVIEW_URL,
          },
        ],
      },
    });
  });
  return asked;
}

/** Open the unit as a reviewer does: from the list. @param {Page} page */
async function openFromTheList(page) {
  await page.goto('/editor?view=reviews');
  await list(page).getByRole('link', { name: 'Fyrir yfirlestur' }).click();
  await unitIsOpen(page);
}

/** From the page's boxes, open a unit of the fixture book's chapter 1. @param {Page} page @param {string} id */
async function openFromTheBoxes(page, id) {
  await page.locator('#book-select').selectOption(BOOK);
  await page.locator('#chapter-select').selectOption('1');
  await card(page, id).click();
}

test.beforeEach(async ({ page }) => {
  await loginAs(page, 'admin');
});

test.describe('"Til baka" from a unit opened in "Yfirlestrar"', () => {
  test('shows the list again, as it is now', async ({ page }) => {
    const asked = await stubList(page);
    await openFromTheList(page);
    const before = asked.count;
    await page.locator('#btn-back').click();
    await expect(list(page).getByRole('link', { name: 'Eftir yfirlestur' })).toBeVisible();
    expect(asked.count).toBe(before + 1);
    await expect(page.locator('#editor-container')).toBeHidden();
    await expect(banner(page)).toBeVisible();
  });

  test('gives the page the list’s own address, and the menu marks it', async ({ page }) => {
    await stubList(page);
    await openFromTheList(page);
    const mark = page.locator('#app-sidebar a[href="/editor?view=reviews"]');
    await expect(mark).not.toHaveClass(/active/);
    await page.locator('#btn-back').click();
    await expect(mark).toHaveClass(/active/);
    expect(await address(page)).toBe('/editor?view=reviews');
  });

  test('leaves no chapter chosen, and none of its units listed', async ({ page }) => {
    await stubList(page);
    await openFromTheList(page);
    await page.locator('#btn-back').click();
    await expect(list(page).getByRole('link')).toBeVisible();
    await expect(units(page)).toHaveCount(0);
    await expect(page.locator('#modules-list')).toBeHidden();
    await expect(page.locator('#chapter-select')).toHaveValue('');
    await expect(page.locator('#chapter-select option:checked')).toHaveText('Veldu kafla...');
    // The same chapter can be chosen again.
    await page.locator('#chapter-select').selectOption('1');
    await expect(card(page, UNIT)).toBeVisible();
  });

  test('asks about unsaved text first, and "no" changes nothing', async ({ page }) => {
    await stubList(page);
    await openFromTheList(page);
    await setFilter(page, 'status', 'all');
    await pressInRow(page.locator('#segments-body tr[data-segment-id] .btn-edit').first());
    const box = page.locator('#segments-body .edit-panel.active textarea');
    await box.fill(`${await box.inputValue()} óvistað`);
    page.once('dialog', (d) => d.dismiss());
    await page.locator('#btn-back').click();
    await expect(page.locator('#editor-container')).toBeVisible();
    await expect(list(page)).toHaveCount(0);
    expect(await address(page)).toBe(REVIEW_URL);
    page.once('dialog', (d) => d.accept());
    await page.locator('#btn-back').click(); // and the unit is left with no draft behind
    await expect(list(page).getByRole('link')).toBeVisible();
  });
});

test.describe('another way in, another way back', () => {
  test('a unit opened from its chapter goes back to the chapter’s units', async ({ page }) => {
    const asked = await stubList(page);
    await page.goto(`/editor?book=${BOOK}&chapter=1&module=${UNIT}`);
    await unitIsOpen(page);
    await page.locator('#btn-back').click();
    await expect(card(page, UNIT)).toBeVisible();
    await expect(list(page)).toHaveCount(0);
    expect(asked.count).toBe(0);
  });

  test('so does another unit opened from the page that showed the list', async ({ page }) => {
    await stubList(page);
    await page.goto('/editor?view=reviews');
    await expect(list(page).getByRole('link')).toBeVisible();
    await openFromTheBoxes(page, OTHER);
    await unitIsOpen(page);
    await page.locator('#btn-back').click();
    await expect(card(page, OTHER)).toBeVisible();
    await expect(list(page)).toHaveCount(0);
  });
});

test.describe('what "Yfirlestrar" put on the page', () => {
  test('does not stay over a unit opened from the boxes', async ({ page }) => {
    await stubList(page);
    await page.goto('/editor?view=reviews');
    await expect(list(page).getByRole('link')).toBeVisible();
    await expect(filter(page)).toHaveValue('pending');
    await openFromTheBoxes(page, OTHER);
    await unitIsOpen(page);
    await expect(list(page)).toHaveCount(0);
    await expect(banner(page)).toHaveCount(0);
    await expect(filter(page)).toHaveValue('all');
    await expect(page.locator('#segments-body tr[data-segment-id]').first()).toBeVisible();
  });

  test('stays when the unit could not be opened', async ({ page }) => {
    await stubList(page);
    await page.route(`**/api/segment-editor/${BOOK}/1/${OTHER}`, (route) =>
      route.fulfill({ status: 500, json: { error: 'prófun' } })
    );
    await page.goto('/editor?view=reviews');
    await expect(list(page).getByRole('link')).toBeVisible();
    await openFromTheBoxes(page, OTHER);
    await expect(page.locator('#toast-container')).toContainText('prófun');
    await expect(list(page).getByRole('link')).toBeVisible();
    await expect(banner(page)).toBeVisible();
    await expect(filter(page)).toHaveValue('pending');
  });

  test('stays over the unit it was opened for, also when the unit is read again', async ({
    page,
  }) => {
    await stubList(page);
    await openFromTheList(page);
    await expect(banner(page)).toBeVisible();
    await expect(filter(page)).toHaveValue('pending');
    await readAgain(page, UNIT);
    await expect(banner(page)).toBeVisible();
    await expect(filter(page)).toHaveValue('pending');
  });

  test('goes along to the unit opened next from a chapter card (B7)', async ({ page }) => {
    await stubList(page);
    await page.goto(`/editor?book=${BOOK}&chapter=1&view=reviews`); // a chapter card's address
    await card(page, OTHER).click();
    await unitIsOpen(page);
    await expect(filter(page)).toHaveValue('pending');
    await readAgain(page, OTHER);
    await expect(filter(page)).toHaveValue('pending');
    await page.locator('#btn-back').click(); // back to where it was opened
    await expect(card(page, UNIT)).toBeVisible();
    await expect(list(page)).toHaveCount(0);
  });
});

test('the chapter box says it is loading only while it is', async ({ page }) => {
  await page.goto('/editor');
  await page.locator('#book-select').selectOption(BOOK);
  await expect(page.locator('#chapter-select option[value="1"]')).toHaveCount(1);
  await expect(page.locator('#chapter-select option:checked')).toHaveText('Veldu kafla...');
});

test('a filter the reader chose stays when the unit is read again', async ({ page }) => {
  await page.goto(`/editor?book=${BOOK}&chapter=1&module=${UNIT}`);
  await unitIsOpen(page);
  await setFilter(page, 'status', 'pending');
  await readAgain(page, UNIT);
  await expect(filter(page)).toHaveValue('pending');
});

/** Read the open unit again, as the page does after a save. @param {Page} page @param {string} id */
async function readAgain(page, id) {
  const answered = page.waitForResponse((r) =>
    r.url().endsWith(`/api/segment-editor/${BOOK}/1/${id}`)
  );
  await page.evaluate((unit) => /** @type {any} */ (window).loadModule(unit, { force: true }), id);
  await answered;
}
