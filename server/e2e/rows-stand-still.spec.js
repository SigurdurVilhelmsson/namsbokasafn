// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { CAPTURE, REFUSAL, stubResearch } = require('./helpers/research');
const { SCROLLBARS, scrollbarWidth, settled, docTop } = require('./helpers/positions');

/**
 * IR-01 (Pass 1 design 2026-12-13, §2): the recording line has its space from the start, so the rows do
 * not move when it arrives, and the space stays empty when nothing is recorded.
 *
 * activity-ticks.js shows and hides the line only through its `hidden` property; the page's own style keeps the
 * hidden line's box (visibility, not display). The session answer is stubbed (helpers/research.js), because the E2E
 * server cannot capture.
 *
 * The rows are measured as an `editor`, who has no pipeline or apply panel whose status text arrives late above
 * them, and only after the loads that redraw what stands above the rows (terms, repetitions, figures) have landed.
 *
 * READ-ONLY: units are opened and measured; nothing is saved.
 */
const BOOK = '__e2e-fixture__';
const CHAPTER = '1';
const MODULE = 'm68664';
const MODULE_URL = `/api/segment-editor/${BOOK}/${CHAPTER}/${MODULE}`;

test.use(SCROLLBARS);

const line = (page) => page.locator('#research-capture-line');
const firstRow = (page) => page.locator('#segments-body tr[data-segment-id]').first();

/** Open the unit, and wait for the background loads that redraw what stands above the rows. */
async function openUnit(page) {
  const background = Promise.all(
    ['terms', 'repetitions', 'figures'].map((what) =>
      page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/${what}`))
    )
  );
  await page.goto(`/editor?book=${BOOK}&chapter=${CHAPTER}&module=${MODULE}`);
  await expect(page.locator('#editor-container')).toBeVisible({ timeout: 15000 });
  await expect(firstRow(page)).toBeVisible({ timeout: 10000 });
  await background;
}

/** The first row's top in the page, once two frames in a row agree. */
const rowTop = (page) => settled(page, () => docTop(firstRow(page)));

/** The line's height and its computed line-height, in px, once two frames in a row agree. */
const lineBox = (page) =>
  settled(page, () =>
    line(page).evaluate((el) => ({
      height: el.getBoundingClientRect().height,
      lineHeight: parseFloat(getComputedStyle(el).lineHeight),
    }))
  );

/** Answer the session only when `release()` is called; the ticks route answers 204. */
async function holdSession(page, answer) {
  let release = () => {};
  const released = new Promise((resolve) => (release = resolve));
  let asked = () => {};
  const wasAsked = new Promise((resolve) => (asked = resolve));
  await page.route('**/api/research/session', async (route) => {
    asked();
    await released;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(answer),
    });
  });
  await page.route('**/api/research/ticks', (route) => route.fulfill({ status: 204 }));
  return { wasAsked, release };
}

test('the rows do not move when the recording line appears', async ({ page }) => {
  await loginAs(page, 'editor');
  const session = await holdSession(page, CAPTURE);
  await openUnit(page);
  await session.wasAsked; // the page has asked, and its answer is held back
  expect(await scrollbarWidth(page)).toBeGreaterThan(0); // control: scrollbars take up room
  await expect(line(page)).toBeHidden();
  const t0 = await rowTop(page);

  session.release();
  await expect(line(page)).toBeVisible();
  const t1 = await rowTop(page);

  // Control: the line shown takes up room, so an unmoved row is not a line of no height.
  const shownHeight = await line(page).evaluate((el) => el.getBoundingClientRect().height);
  expect(shownHeight).toBeGreaterThan(0);
  expect(t1 - t0).toBe(0);
});

test('the space is kept when nothing is recorded', async ({ page }) => {
  await loginAs(page, 'editor');

  await stubResearch(page, REFUSAL);
  const refusedAnswer = page.waitForResponse((r) => r.url().endsWith('/api/research/session'));
  await openUnit(page);
  await refusedAnswer;
  await expect(line(page)).toBeHidden();
  await expect(line(page)).toHaveAttribute('hidden', '');
  const refused = await rowTop(page);

  // The same unit, role and window with a session that captures.
  await page.context().unroute('**/api/research/session');
  await stubResearch(page, CAPTURE);
  await openUnit(page);
  await expect(line(page)).toBeVisible();
  const captured = await rowTop(page);

  expect(refused).toBe(captured);
});

test('the line stays one line at 1024 px', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  await loginAs(page, 'editor');
  await stubResearch(page, CAPTURE);
  await openUnit(page);
  expect(await scrollbarWidth(page)).toBeGreaterThan(0); // control: scrollbars take up room in this window too
  await expect(line(page)).toBeVisible();

  const shown = await lineBox(page);
  expect(Number.isFinite(shown.lineHeight)).toBe(true);
  expect(shown.lineHeight).toBeGreaterThan(0);
  expect(Math.abs(shown.height - shown.lineHeight)).toBeLessThanOrEqual(1);

  // Control: the same reading sees a line that wraps.
  await page.addStyleTag({ content: '#research-capture-line { width: 3em; }' });
  const wrapped = await lineBox(page);
  expect(wrapped.height).toBeGreaterThanOrEqual(2 * wrapped.lineHeight - 1);
});
