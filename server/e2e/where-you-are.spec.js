// @ts-check
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');
const { answerMayWrite } = require('./helpers/unit-answer');
const { setFilter } = require('./helpers/toolbar');

/**
 * Interface design two, row 5 (§2 and §7, items 5 and 6): IR-14's row numbers and title-bar status, and IR-15's
 * reload. Row 8 (the line that stays, the button) is not here.
 *
 * IR-14: each row shows its place in the whole unit, so a filter leaves gaps; the title bar shows, beside the title and
 * not in it, how many rows are handled ("12/202 bútar afgreiddir": an edit or a confirmation, as the progress strip
 * counts today) and whether anything is unsaved. The strip turns green only when the two counts are equal: it rounded
 * first, so in a long unit it went green one row early.
 * IR-15: once a unit has loaded, the address names it (history.replaceState), so a reload brings it back; segment and
 * view go when the unit changes.
 *
 * Typing here saves nothing; the one unit whose answer is changed is changed in the browser only (route.fulfill).
 */
const UI = new Function(
  `${fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'ui-strings.js'), 'utf8')}; return UI;`
)();
const BOOK = 'efnafraedi-2e';

/** @param {string} chapter @param {string} moduleId */
const moduleUrl = (chapter, moduleId) => `/api/segment-editor/${BOOK}/${chapter}/${moduleId}`;
/** @param {string} chapter @param {string} moduleId */
const unitLink = (chapter, moduleId) =>
  `/editor?book=${BOOK}&chapter=${chapter}&module=${moduleId}`;

/** Both background loads of a unit, each of which re-renders the table. @param {import('@playwright/test').Page} page */
const backgroundLoads = (page, chapter = '1', moduleId = 'm68664') =>
  Promise.all([
    page.waitForResponse((r) => r.url().endsWith(`${moduleUrl(chapter, moduleId)}/terms`)),
    page.waitForResponse((r) => r.url().endsWith(`${moduleUrl(chapter, moduleId)}/repetitions`)),
  ]);

/** @param {import('@playwright/test').Page} page @param {string} url */
async function openByLink(page, url, chapter = '1', moduleId = 'm68664') {
  const background = backgroundLoads(page, chapter, moduleId);
  await page.goto(url);
  await expect(page.locator('#segments-body tr').first()).toBeVisible({ timeout: 10000 });
  await background;
}

/** Each shown row's id and the number it shows. @param {import('@playwright/test').Page} page */
const shownNumbers = (page) =>
  page
    .locator('#segments-body tr.segment-row')
    .evaluateAll((rows) =>
      rows.map((tr) => [
        tr.getAttribute('data-segment-id'),
        tr.querySelector('.seg-num')?.textContent?.trim() ?? null,
      ])
    );

/** Rows with an edit or a confirmation, as the server answered. @param {any} data */
const handledCount = (data) =>
  data.segments.filter(
    (/** @type {any} */ s) =>
      (data.edits[s.segmentId] || []).length > 0 || !!data.acceptances?.[s.segmentId]
  ).length;

test.describe('IR-14: you can see where you are', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'editor');
  });

  test('each row shows its place in the whole unit, also under a filter and with a pane open', async ({
    page,
  }) => {
    // §C307 A1: this login has no users row, so chemistry answers it mayWrite false. This test opens a pane and saves
    // nothing, so the unit's answer says the reader may write, as for one who may.
    await answerMayWrite(page, moduleUrl('1', 'm68664'));
    const data = await (await page.request.get(moduleUrl('1', 'm68664'))).json();
    const place = new Map(
      data.segments.map((/** @type {any} */ s, /** @type {number} */ i) => [
        s.segmentId,
        String(i + 1),
      ])
    );
    await openByLink(page, unitLink('1', 'm68664'));
    const all = await shownNumbers(page);
    expect(all.length).toBe(data.segments.length);
    expect(all).toEqual(all.map(([id]) => [id, place.get(id)]));

    // A pane with unsaved text on a paragraph, then only the titles: that row stays, untouched, beside the titles.
    const para = data.segments.find(
      (/** @type {any} */ s, /** @type {number} */ i) => i > 2 && s.segmentType === 'para'
    );
    const row = page.locator(`#segments-body tr[data-segment-id="${para.segmentId}"]`);
    await pressInRow(row.locator('.btn-edit').first());
    await row.locator('textarea').first().fill('IR-14 róf');
    await setFilter(page, 'type', 'title');
    const titles = data.segments
      .filter((/** @type {any} */ s) => s.segmentType === 'title')
      .map((/** @type {any} */ s) => s.segmentId);
    await expect(page.locator('#segments-body tr.segment-row')).toHaveCount(titles.length + 1);
    const filtered = await shownNumbers(page);
    expect(filtered).toEqual(filtered.map(([id]) => [id, place.get(id)]));
    // Control: the filter left gaps, so a number counted within the shown rows would differ.
    const shown = filtered.map(([, n]) => Number(n));
    expect(shown.some((n, i) => n !== i + 1)).toBe(true);
  });

  test('in a window too small for the toolbar to stay in view, the title bar shows beside the title what is left and what is unsaved', async ({
    page,
  }) => {
    await answerMayWrite(page, moduleUrl('1', 'm68664')); // §C307 A1, as in the test above
    const data = await (await page.request.get(moduleUrl('1', 'm68664'))).json();
    await openByLink(page, unitLink('1', 'm68664'));
    const total = data.segments.length;
    const counted = UI.segmentEditor.remaining(total - handledCount(data), total);
    expect(counted).toMatch(/ eftir$/);
    const status = page.locator('#topbar-status');
    await expect(status).toHaveText(counted);
    await expect(page.locator('#module-progress-text')).toHaveText(counted);
    // §C307 B1: at 1280 × 720 the toolbar stays in view and says it, so the title bar does not say it again.
    await expect(status).toBeHidden();
    await page.setViewportSize({ width: 1000, height: 720 });
    await expect(status).toBeVisible();
    // Beside the title, not in it.
    expect(
      await page.evaluate(() => {
        const title = document.getElementById('topbar-title');
        const status = document.getElementById('topbar-status');
        return (
          !!title && !!status && title.nextElementSibling === status && !title.contains(status)
        );
      })
    ).toBe(true);

    const para = data.segments.find(
      (/** @type {any} */ s, /** @type {number} */ i) => i > 2 && s.segmentType === 'para'
    );
    const row = page.locator(`#segments-body tr[data-segment-id="${para.segmentId}"]`);
    await pressInRow(row.locator('.btn-edit').first());
    await row.locator('textarea').first().fill('IR-14 róf');
    await expect(status).toContainText(UI.save.unsaved(1));
    await expect(status).toContainText(counted);

    // Leaving the unit takes the status with it.
    page.on('dialog', (d) => d.accept().catch(() => {}));
    await page.locator('#btn-back').click();
    await expect(page.locator('#module-selector')).toBeVisible();
    await expect(status).toHaveCount(0);
  });

  /** m68692 has 400 rows: 399 handled rounds to 100 %. @param {import('@playwright/test').Page} page @param {number} left */
  async function openWithAllButHandled(page, left) {
    await page.route(`**${moduleUrl('2', 'm68692')}`, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch();
      const json = await response.json();
      json.acceptances = {};
      json.segments.slice(0, json.segments.length - left).forEach((/** @type {any} */ s) => {
        json.acceptances[s.segmentId] = {
          segment_id: s.segmentId,
          accepted_by: 'e2e',
          accepted_at: new Date().toISOString(),
        };
      });
      json.edits = {};
      await route.fulfill({ response, json });
    });
    await openByLink(page, unitLink('2', 'm68692'), '2', 'm68692');
    return page
      .locator('#module-progress-fill')
      .evaluate((el) => /** @type {HTMLElement} */ (el).style.background);
  }

  test('the strip stays unfinished with one row left in a long unit', async ({ page }) => {
    expect(await openWithAllButHandled(page, 1)).not.toBe('var(--success)');
    await expect(page.locator('#module-progress-text')).toHaveText(
      UI.segmentEditor.remaining(1, 400)
    );
  });

  test('control: the strip turns green when every row is handled', async ({ page }) => {
    expect(await openWithAllButHandled(page, 0)).toBe('var(--success)');
  });
});

test.describe('IR-15: a reload brings back the unit you were in', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'editor');
  });

  test('a unit opened from the list is named in the address, and a reload opens it again', async ({
    page,
  }) => {
    await page.goto(`/editor?book=${BOOK}&chapter=1`);
    const card = page.locator('.module-card[data-module-id="m68667"]');
    await expect(card).toBeVisible({ timeout: 10000 });
    const background = backgroundLoads(page, '1', 'm68667');
    await card.click();
    await expect(page.locator('#segments-body tr').first()).toBeVisible({ timeout: 10000 });
    await background;
    const title = await page.locator('#topbar-title').textContent();
    const params = new URL(page.url()).searchParams;
    expect([params.get('book'), params.get('chapter'), params.get('module')]).toEqual([
      BOOK,
      '1',
      'm68667',
    ]);

    const again = backgroundLoads(page, '1', 'm68667');
    await page.reload();
    await expect(page.locator('#segments-body tr').first()).toBeVisible({ timeout: 10000 });
    await again;
    await expect(page.locator('#topbar-title')).toHaveText(/** @type {string} */ (title));
  });

  test('segment and view stay with their unit and go when another unit opens', async ({ page }) => {
    const data = await (await page.request.get(moduleUrl('1', 'm68664'))).json();
    const segment = data.segments[2].segmentId;
    await openByLink(page, `${unitLink('1', 'm68664')}&view=reviews&segment=${segment}`);
    let params = new URL(page.url()).searchParams;
    expect([params.get('module'), params.get('view'), params.get('segment')]).toEqual([
      'm68664',
      'reviews',
      segment,
    ]);

    // "Til baka" from a review is back on its list, at the list's own address (§C307 IR-25).
    await page.locator('#btn-back').click();
    await expect(page.locator('#review-list')).toBeVisible({ timeout: 10000 });
    await page.locator('#book-select').selectOption(BOOK);
    await page.locator('#chapter-select').selectOption('1');
    const card = page.locator('.module-card[data-module-id="m68667"]');
    await expect(card).toBeVisible({ timeout: 10000 });
    const background = backgroundLoads(page, '1', 'm68667');
    await card.click();
    await expect(page.locator('#segments-body tr').first()).toBeVisible({ timeout: 10000 });
    await background;
    params = new URL(page.url()).searchParams;
    expect([params.get('book'), params.get('chapter'), params.get('module')]).toEqual([
      BOOK,
      '1',
      'm68667',
    ]);
    expect([params.get('view'), params.get('segment')]).toEqual([null, null]);
  });

  test('leaving a unit for its chapter does not touch the address, and the next unit drops the segment', async ({
    page,
  }) => {
    const data = await (await page.request.get(moduleUrl('1', 'm68664'))).json();
    await openByLink(page, `${unitLink('1', 'm68664')}&segment=${data.segments[2].segmentId}`);
    const before = page.url();
    expect(new URL(before).searchParams.get('segment')).toBe(data.segments[2].segmentId);
    await page.locator('#btn-back').click();
    const card = page.locator('.module-card[data-module-id="m68667"]');
    await expect(card).toBeVisible({ timeout: 10000 });
    expect(page.url()).toBe(before);
    const background = backgroundLoads(page, '1', 'm68667');
    await card.click();
    await expect(page.locator('#segments-body tr').first()).toBeVisible({ timeout: 10000 });
    await background;
    const params = new URL(page.url()).searchParams;
    expect([params.get('module'), params.get('segment')]).toEqual(['m68667', null]);
  });
});
