// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');

/**
 * §C307 A4, labels: the edit box has a name; the format toolbar's U, subscript and superscript buttons each have one
 * of their own; the English a row shows is read as English, while the page's Icelandic around it stays Icelandic; and
 * Framvinda's book list has a name.
 *
 * Names are asserted as the browser computes them (the accessible name), not as attributes, so a name that the
 * button's text or a later attribute overrides still fails here. A language is asserted as the nearest `lang`, which is
 * what a screen reader reads a text in.
 *
 * READ-ONLY: nothing is written to the server. One test rewrites the unit GET on its own page.
 */
const BOOK = '__e2e-fixture__';
const CHAPTER = '1';
const MODULE = 'm68664';
const MODULE_URL = `/api/segment-editor/${BOOK}/${CHAPTER}/${MODULE}`;
const USER_ID = 88720;
const USERNAME = 'e2e-a4-labels';

/** The language a node is read in: its nearest `lang`. */
const langOf = (locator) =>
  locator.evaluate((el) => {
    const owner = el.closest('[lang]');
    return owner ? owner.getAttribute('lang') : null;
  });

/** Open the unit; `rewrite`, if given, changes the served segments first. */
async function openUnit(page, rewrite) {
  if (rewrite) {
    await page.route(`**${MODULE_URL}`, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch();
      const json = await response.json();
      rewrite(json.segments);
      await route.fulfill({ response, json });
    });
  }
  await page.goto(`/editor?book=${BOOK}&chapter=${CHAPTER}&module=${MODULE}`);
  await expect(page.locator('#segments-body tr[data-segment-id]').first()).toBeVisible();
}

/** The first row that has an edit button and English. */
const editableRow = (page) =>
  page
    .locator('#segments-body tr[data-segment-id]')
    .filter({ has: page.locator('.btn-edit') })
    .filter({ has: page.locator('td.col-en .segment-content:not(:has(em.text-muted))') })
    .first();

test.describe('§C307 A4: the edit box and its toolbar have names', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'admin', USER_ID, { username: USERNAME });
  });

  test('the edit box is named', async ({ page }) => {
    await openUnit(page);
    const row = editableRow(page);
    await pressInRow(row.locator('.btn-edit'));
    const box = row.locator('.edit-panel.active textarea');
    await expect(box).toHaveCount(1);
    await expect(box).toHaveAccessibleName('Íslenski textinn');
  });

  test('U, subscript and superscript are named by what they do, and U says so on hover too', async ({
    page,
  }) => {
    await openUnit(page);
    const row = editableRow(page);
    await pressInRow(row.locator('.btn-edit'));
    const toolbar = row.locator('.edit-panel.active .format-toolbar');
    await expect(toolbar.locator('[data-format="underline"]')).toHaveAccessibleName('Undirstrikað');
    await expect(toolbar.locator('[data-format="sub"]')).toHaveAccessibleName('Niðurskrift');
    await expect(toolbar.locator('[data-format="sup"]')).toHaveAccessibleName('Uppskrift');
    await expect(toolbar.locator('[data-format="underline"]')).toHaveAttribute(
      'title',
      'Undirstrikað'
    );
  });

  test("no two of the toolbar's six buttons share a name", async ({ page }) => {
    await openUnit(page);
    const row = editableRow(page);
    await pressInRow(row.locator('.btn-edit'));
    const snapshot = await row.locator('.edit-panel.active .format-toolbar').ariaSnapshot();
    const names = [...snapshot.matchAll(/- button "([^"]*)"/g)].map((m) => m[1]);
    expect(names).toHaveLength(6); // the parse saw every button, so the set below is not vacuous
    expect(new Set(names).size).toBe(6);
  });
});

test.describe('§C307 A4: English is read as English', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'admin', USER_ID, { username: USERNAME });
  });

  test("a row's English is read as English, and its Icelandic as Icelandic", async ({ page }) => {
    await openUnit(page);
    const row = editableRow(page);
    expect(await langOf(row.locator('td.col-en .segment-content'))).toBe('en');
    expect(await langOf(row.locator('td.col-is .segment-content'))).toBe('is');
  });

  test('a row with no English says so in Icelandic', async ({ page }) => {
    let emptied = null;
    await openUnit(page, (segments) => {
      const seg = segments.find((s) => s.en && s.segmentType === 'para');
      emptied = seg.segmentId;
      seg.en = '';
    });
    const cell = page.locator(`#segments-body tr[data-segment-id="${emptied}"] td.col-en`);
    await expect(cell.locator('em.text-muted')).toHaveText('Engin enska');
    expect(await langOf(cell.locator('em.text-muted'))).toBe('is');
  });
});

test.describe('§C307 A4: Framvinda', () => {
  test('the book list is named', async ({ page }) => {
    await loginAs(page, 'admin', USER_ID, { username: USERNAME });
    await page.goto('/progress');
    await expect(page.locator('#book-select')).toHaveAccessibleName('Bók');
  });
});
