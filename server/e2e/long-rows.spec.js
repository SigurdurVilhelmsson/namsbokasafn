// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');
const {
  SCROLLBARS,
  scrollbarWidth,
  settled,
  viewRect,
  scrollPaddingTop,
} = require('./helpers/positions');

/**
 * IR-07 (Pass 1 design 2026-12-13): a long row shows all its text, the wheel over a long cell scrolls the page,
 * an open row that still shows its saved Icelandic (marked suggestions) keeps the limit on it, and a highlighted row taller than the window
 * starts at the scroll padding, below the sticky bar.
 *
 * Nothing under books/ is touched: the long text comes from rewriting the first unit GET (route.fetch + fulfill).
 */
test.use(SCROLLBARS);

const BOOK = '__e2e-fixture__';
const CHAPTER = '1';
const MODULE = 'm68664';
const MODULE_URL = `/api/segment-editor/${BOOK}/${CHAPTER}/${MODULE}`;
const USER_ID = 88607;
const LONG = Array.from({ length: 500 }, (_, i) => `word${i}`).join(' ') + ' end';

/** Both background loads re-render the table; touch it only after they have. */
const backgroundLoads = (page) =>
  Promise.all([
    page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/terms`)),
    page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/repetitions`)),
  ]);

async function open(page) {
  const background = backgroundLoads(page);
  await page.goto(`/editor?book=${BOOK}&chapter=${CHAPTER}&module=${MODULE}`);
  await expect(page.locator('#editor-container')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#segments-body tr').first()).toBeVisible({ timeout: 10000 });
  await background;
}

/** The first row the keyboard stream paints: press the key once on an untouched page and read the highlight. */
async function firstStreamTarget(page) {
  await open(page);
  await page.keyboard.press('Control+Shift+Enter');
  const cursor = page.locator('#segments-body tr.kbd-cursor');
  await expect(cursor).toHaveCount(1);
  return /** @type {string} */ (await cursor.getAttribute('data-segment-id'));
}

async function openWithLongRow(page, { every = false, suggestions = false } = {}) {
  const id = await firstStreamTarget(page);
  let served = 0;
  await page.route(`**${MODULE_URL}`, async (route) => {
    served++;
    if (served > 1 || route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const json = await response.json();
    // `every`: concurrent specs share the fixture and may change which row the stream paints first.
    for (const seg of json.segments.filter((s) => every || s.segmentId === id)) {
      seg.en = LONG;
      seg.is = LONG;
      if (suggestions) seg.suggestions = { groups: [], tagged: [] };
    }
    await route.fulfill({ response, json });
  });
  const background = backgroundLoads(page);
  await page.reload();
  await background;
  await expect(page.locator('#segments-body tr').first()).toBeVisible({ timeout: 10000 });
  return page.locator(`#segments-body tr[data-segment-id="${id}"]`);
}

test.describe('IR-07: long rows show all their text', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'admin', USER_ID);
  });

  test('a long row shows all its text', async ({ page }) => {
    const row = await openWithLongRow(page);
    expect(await scrollbarWidth(page)).toBeGreaterThan(0);
    const cells = row.locator('.segment-content');
    await expect(cells).toHaveCount(2);
    for (const i of [0, 1]) {
      const [scroll, client] = await cells
        .nth(i)
        .evaluate((el) => [el.scrollHeight, el.clientHeight]);
      expect(scroll - client).toBeLessThanOrEqual(1);
      expect(client).toBeGreaterThan(200);
    }
  });

  test('the wheel over a long cell scrolls the page', async ({ page }) => {
    const row = await openWithLongRow(page);
    await row.locator('.segment-content').first().scrollIntoViewIfNeeded();
    const box = await viewRect(row.locator('.segment-content').first());
    const before = await page.evaluate(() => window.scrollY);
    await page.mouse.move(box.left + 20, Math.min(box.top + 60, 600));
    await page.mouse.wheel(0, 300);
    const after = await settled(page, () => page.evaluate(() => window.scrollY));
    expect(after - before).toBeGreaterThan(250);
    expect(after - before).toBeLessThan(350);
  });

  // §C307 B4: an open row shows its saved text only where that text carries marked suggestions.
  test('an open row with suggestions keeps the limit on its saved Icelandic', async ({ page }) => {
    const row = await openWithLongRow(page, { suggestions: true });
    await pressInRow(row.locator('.btn-edit'));
    await expect(row).toHaveClass(/editing/);
    await expect(row.locator('.col-is > .segment-content')).toBeVisible();
    expect(
      await row.locator('.col-is .segment-content').evaluate((el) => getComputedStyle(el).maxHeight)
    ).toBe('200px');
    expect(
      await row.locator('.col-en .segment-content').evaluate((el) => getComputedStyle(el).maxHeight)
    ).toBe('none');
  });

  test('a tall highlighted row starts at the padding', async ({ page }) => {
    await openWithLongRow(page, { every: true });
    expect(await scrollbarWidth(page)).toBeGreaterThan(0);
    const padding = await scrollPaddingTop(page);
    // A press before the page has wired its keys does nothing, so retry only while nothing is painted: a second
    // press on a painted row would confirm it.
    const cursor = page.locator('#segments-body tr.kbd-cursor');
    await expect(async () => {
      if ((await cursor.count()) === 0) await page.keyboard.press('Control+Shift+Enter');
      await expect(cursor).toHaveCount(1, { timeout: 1000 });
    }).toPass({ timeout: 10000 });
    expect((await viewRect(cursor)).height).toBeGreaterThan(720 - padding);
    const top = (await settled(page, () => viewRect(cursor))).top;
    expect(Math.abs(top - padding)).toBeLessThanOrEqual(2);
    const barBottom = (await viewRect(page.locator('.topbar'))).bottom;
    expect(top).toBeGreaterThanOrEqual(barBottom);
  });
});
