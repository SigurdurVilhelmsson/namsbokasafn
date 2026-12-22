// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');
const { openMenu } = require('./helpers/toolbar');

/**
 * IR-12 (Pass 1 design 2026-12-13): Enter opens the highlighted row, or the row whose text was clicked, and only when
 * nothing else owns the key. After Escape closes a box, the row's Icelandic cell holds the focus, so Enter reopens it.
 * The plain "Breyta" carries the Enter tooltip; "Breyta aftur" keeps its own.
 *
 * READ-ONLY. Nothing is written to the server: the unit GET is rewritten on this page alone (route.fetch + fulfill), so
 * every row is virgin except the planted ones, and any write the page sends is recorded and refused (asserted empty).
 * User id 88660 is this spec's alone.
 */
const BOOK = '__e2e-fixture__';
const CHAPTER = '1';
const MODULE = 'm68664';
const MODULE_URL = `/api/segment-editor/${BOOK}/${CHAPTER}/${MODULE}`;
const USER_ID = 88660;
const USERNAME = 'e2e-enter-opens-row';
/** The approved tooltip, byte for byte (the design's Global Constraints). */
const TOOLTIP = 'Breyta bútnum (Enter þegar hann er auðkenndur)';

const rowOf = (page, segmentId) =>
  page.locator(`#segments-body tr[data-segment-id="${segmentId}"]`);
const panes = (page) => page.locator('#segments-body .edit-panel.active');
const cursorRow = (page) => page.locator('#segments-body tr.kbd-cursor');

/** Both background loads re-render the table; touch it only after they have. */
const backgroundLoads = (page) =>
  Promise.all([
    page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/terms`)),
    page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/repetitions`)),
  ]);

/** A planted edit by `username` on `seg`. */
const plantedEdit = (seg, id, status, username, appliedAt = null) => ({
  id,
  segment_id: seg.segmentId,
  status,
  editor_username: username,
  reviewer_username: null,
  reviewer_note: null,
  category: null,
  editor_note: null,
  original_content: seg.is,
  edited_content: `${seg.is} (older)`,
  created_at: '2026-12-01 10:00:00',
  applied_at: appliedAt,
});

/**
 * Open the unit as one reader, with its rows virgin except four planted ones (in module order among the text rows):
 * `foreign` holds another editor's pending edit, so it offers no Breyta; `published` holds an applied approval, so it
 * offers "Breyta aftur"; `rejected` holds this reader's own rejected edit, so it draws the plain Breyta through the
 * edit branch; `plain` is virgin. Resolves to those rows and the list of writes the page tried.
 */
async function setUp(page) {
  await loginAs(page, 'admin', USER_ID, { username: USERNAME });
  const res = await page.request.get(MODULE_URL);
  expect(res.ok()).toBe(true);
  const data = await res.json();
  const text = data.segments.filter((s) => s.hasTranslation && s.is && s.segmentType === 'para');
  expect(text.length, 'rows to choose from').toBeGreaterThan(8);
  const [first, second, foreign, published, rejected] = text;
  const writes = [];
  await page.route(`**${MODULE_URL}`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const json = await response.json();
    json.acceptances = {};
    json.otherPendingSegments = [];
    json.edits = {
      [foreign.segmentId]: [plantedEdit(foreign, 987601, 'pending', 'e2e-someone-else')],
      [published.segmentId]: [
        plantedEdit(published, 987602, 'approved', 'e2e-someone-else', '2026-12-02 10:00:00'),
      ],
      [rejected.segmentId]: [plantedEdit(rejected, 987603, 'rejected', USERNAME)],
    };
    await route.fulfill({ response, json });
  });
  await page.route('**/api/segment-editor/**', (route) => {
    const method = route.request().method();
    if (method === 'GET') return route.fallback();
    writes.push(`${method} ${route.request().url()}`);
    return route.fulfill({ status: 500, contentType: 'application/json', body: '{}' });
  });
  const background = backgroundLoads(page);
  await page.goto(`/editor?book=${BOOK}&chapter=${CHAPTER}&module=${MODULE}`);
  await expect(page.locator('#editor-container')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#segments-body tr').first()).toBeVisible({ timeout: 10000 });
  await background;
  return { first, second, foreign, published, rejected, writes };
}

/** Put the focus on the page body, as it stands after a click on empty space or a closed pane. */
const focusBody = (page) =>
  page.evaluate(() => /** @type {HTMLElement} */ (document.activeElement)?.blur());

test.describe('IR-12 Enter opens a row', () => {
  test('Enter opens the highlighted row', async ({ page }) => {
    const { writes } = await setUp(page);
    await page.keyboard.press('Control+Shift+Enter'); // nothing highlighted: the first press paints the next row
    await expect(cursorRow(page)).toHaveCount(1);
    const id = await cursorRow(page).getAttribute('data-segment-id');
    const row = rowOf(page, String(id));
    const before = await row.locator('textarea').inputValue(); // the box's text, read while it is closed
    await focusBody(page);
    await expect(panes(page)).toHaveCount(0);

    await page.keyboard.press('Enter');
    await expect(row.locator('.edit-panel.active')).toHaveCount(1);
    await expect(row.locator('textarea')).toBeFocused();
    // The key opened the box and typed nothing into it (no line break dirtying the row).
    await expect(row.locator('textarea')).toHaveValue(before);
    await expect(panes(page)).toHaveCount(1);
    expect(writes).toEqual([]);
  });

  test('Enter opens the row whose text was clicked', async ({ page }) => {
    const { first, second, writes } = await setUp(page);
    // The Icelandic cell of one row and the English cell of another: both are cells of their own row.
    await rowOf(page, first.segmentId).locator('.col-is .segment-content').click();
    await page.keyboard.press('Enter');
    await expect(rowOf(page, first.segmentId).locator('.edit-panel.active')).toHaveCount(1);
    await expect(rowOf(page, first.segmentId).locator('textarea')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(panes(page)).toHaveCount(0);

    await rowOf(page, second.segmentId).locator('.col-en .segment-content').click();
    await page.keyboard.press('Enter');
    await expect(rowOf(page, second.segmentId).locator('.edit-panel.active')).toHaveCount(1);
    await expect(panes(page)).toHaveCount(1);
    expect(writes).toEqual([]);
  });

  test('Enter does nothing in a select, a button, the lookup or with a modifier', async ({
    page,
  }) => {
    const { first, second, writes } = await setUp(page);
    await page.keyboard.press('Control+Shift+Enter'); // the highlight: a row Enter would open from the body
    await expect(cursorRow(page)).toHaveCount(1);
    const highlighted = String(await cursorRow(page).getAttribute('data-segment-id'));

    // A filter select keeps the key.
    await openMenu(page, 'filter');
    await page.locator('#filter-status').focus();
    await page.keyboard.press('Enter');
    await expect(panes(page)).toHaveCount(0);

    // The term lookup keeps it.
    await openMenu(page, 'search');
    await page.locator('#term-lookup').focus();
    await page.keyboard.press('Enter');
    await expect(panes(page)).toHaveCount(0);

    // A focused Breyta opens through its own click, and Enter must not open the highlighted row as well.
    const other = highlighted === first.segmentId ? second : first;
    await rowOf(page, other.segmentId).hover(); // a closed row's buttons are hidden, and take no focus (§C307 B3)
    await rowOf(page, other.segmentId).locator('.btn-edit').focus();
    await page.keyboard.press('Enter');
    await expect(rowOf(page, other.segmentId).locator('.edit-panel.active')).toHaveCount(1);
    await expect(rowOf(page, highlighted).locator('.edit-panel.active')).toHaveCount(0);
    await expect(panes(page)).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(panes(page)).toHaveCount(0);

    // A modifier changes the key: Alt, Shift, Ctrl and Cmd+Enter open nothing from the body.
    for (const key of ['Alt+Enter', 'Shift+Enter', 'Control+Enter', 'Meta+Enter']) {
      await focusBody(page);
      await page.keyboard.press(key);
      await page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      );
      await expect(panes(page), key).toHaveCount(0);
    }

    // Control: the same state, the same body focus, and a plain Enter does open the highlighted row.
    await focusBody(page);
    await page.keyboard.press('Enter');
    await expect(panes(page)).toHaveCount(1);
    expect(writes).toEqual([]);
  });

  test('Enter does not open a row that offers no Breyta', async ({ page }) => {
    const { first, foreign, writes } = await setUp(page);
    const foreignRow = rowOf(page, foreign.segmentId);
    await expect(foreignRow.locator('.btn-edit')).toHaveCount(0);
    await foreignRow.locator('.col-is .segment-content').click();
    await page.keyboard.press('Enter');
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    );
    await expect(panes(page)).toHaveCount(0);

    // Control: a row that offers Breyta opens from the same gesture.
    await rowOf(page, first.segmentId).locator('.col-is .segment-content').click();
    await page.keyboard.press('Enter');
    await expect(rowOf(page, first.segmentId).locator('.edit-panel.active')).toHaveCount(1);
    expect(writes).toEqual([]);
  });

  test('after Escape closes a box, Enter opens it again', async ({ page }) => {
    const { first, writes } = await setUp(page);
    await page.keyboard.press('Control+Shift+Enter'); // a highlight Escape must neither move nor scroll to
    await expect(cursorRow(page)).toHaveCount(1);
    const highlighted = await cursorRow(page).getAttribute('data-segment-id');
    // Precondition: the box closed below is not the highlighted row, so "the highlight stays" can fail.
    expect(highlighted).not.toBe(first.segmentId);
    const row = rowOf(page, first.segmentId);
    await pressInRow(row.locator('.btn-edit'));
    await expect(row.locator('.edit-panel.active')).toHaveCount(1);
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    );
    const scrollBefore = await page.evaluate(() => window.scrollY);

    await page.keyboard.press('Escape');
    await expect(panes(page)).toHaveCount(0);
    await expect(row.locator('.col-is .segment-content')).toBeFocused();
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    );
    expect(await page.evaluate(() => window.scrollY), 'Escape does not scroll').toBe(scrollBefore);
    await expect(cursorRow(page)).toHaveCount(1);
    expect(await cursorRow(page).getAttribute('data-segment-id'), 'the highlight stays').toBe(
      highlighted
    );

    await page.keyboard.press('Enter');
    await expect(row.locator('.edit-panel.active')).toHaveCount(1);
    await expect(row.locator('textarea')).toBeFocused();
    await expect(panes(page)).toHaveCount(1);
    expect(writes).toEqual([]);
  });

  test('Breyta has the Enter tooltip; Breyta aftur keeps its own', async ({ page }) => {
    const { first, published, rejected, writes } = await setUp(page);
    const againTooltip = await page.evaluate(() => UI.editAgain.tooltip);
    expect(againTooltip).not.toBe(TOOLTIP);
    await expect(rowOf(page, first.segmentId).locator('.btn-edit')).toHaveText('Breyta');
    await expect(rowOf(page, first.segmentId).locator('.btn-edit')).toHaveAttribute(
      'title',
      TOOLTIP
    );
    // The edit branch draws the plain Breyta too (a rejected edit of the reader's own).
    await expect(rowOf(page, rejected.segmentId).locator('.btn-edit')).toHaveText('Breyta');
    await expect(rowOf(page, rejected.segmentId).locator('.btn-edit')).toHaveAttribute(
      'title',
      TOOLTIP
    );
    await expect(rowOf(page, published.segmentId).locator('.btn-edit')).toHaveText('Breyta aftur');
    await expect(rowOf(page, published.segmentId).locator('.btn-edit')).toHaveAttribute(
      'title',
      againTooltip
    );
    expect(writes).toEqual([]);
  });

  test('Enter with the history open does not open the row behind it', async ({ page }) => {
    const { writes } = await setUp(page);
    await page.route(`**${MODULE_URL}/versions`, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ versions: [] }),
      })
    );
    await page.keyboard.press('Control+Shift+Enter'); // the highlight Enter would open from the body
    await expect(cursorRow(page)).toHaveCount(1);
    const id = String(await cursorRow(page).getAttribute('data-segment-id'));
    await openMenu(page, 'manage');
    await page.locator('#btn-history').click();
    const overlay = page.locator('#vh-overlay');
    await expect(overlay).toHaveClass(/active/);
    // A click on the overlay's list leaves the focus on the page under it: the control that the setup is live.
    await page.locator('#vh-overlay .vh-modal header h3').click();
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);

    await page.keyboard.press('Enter');
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    );
    await expect(panes(page)).toHaveCount(0);

    // Control: closed again, the same Enter opens the highlighted row.
    await page.locator('#vh-close').click();
    await expect(overlay).not.toHaveClass(/active/);
    await focusBody(page);
    await page.keyboard.press('Enter');
    await expect(rowOf(page, id).locator('.edit-panel.active')).toHaveCount(1);
    expect(writes).toEqual([]);
  });

  // Back hides the unit's table but leaves its rows in the page, the highlight still painted on one (leaveModule).
  // Enter on the module list must not open a box in the unit that was left.
  test('after Back, Enter on the module list opens nothing in the unit left', async ({ page }) => {
    const { writes } = await setUp(page);
    await page.keyboard.press('Control+Shift+Enter'); // the highlight Enter would open
    await expect(cursorRow(page)).toHaveCount(1);
    const id = String(await cursorRow(page).getAttribute('data-segment-id'));
    // Control: before Back, the same Enter from the body opens the highlighted row.
    await focusBody(page);
    await page.keyboard.press('Enter');
    await expect(rowOf(page, id).locator('.edit-panel.active')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(panes(page)).toHaveCount(0);

    await page.locator('#btn-back').click();
    await expect(page.locator('#editor-container')).toBeHidden();
    await expect(page.locator('#module-selector')).toBeVisible();
    await expect(page.locator('.module-card').first()).toBeVisible({ timeout: 10000 });
    await expect(cursorRow(page)).toHaveCount(1); // the left unit's highlight is still in the page, hidden
    // The hidden Back button gives the focus up to the page body, where Enter reads the highlight.
    await expect
      .poll(() => page.evaluate(() => document.activeElement === document.body))
      .toBe(true);
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    );
    const scrollBefore = await page.evaluate(() => window.scrollY);

    await page.keyboard.press('Enter');
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    );
    await expect(page.locator('.edit-panel.active')).toHaveCount(0);
    expect(await page.evaluate(() => window.scrollY), 'Enter does not scroll').toBe(scrollBefore);
    expect(writes).toEqual([]);
  });

  test('Enter opening a row pauses the suggestion buttons, as a key redraw does', async ({
    page,
  }) => {
    const { first, writes } = await setUp(page);
    await rowOf(page, first.segmentId).locator('.col-is .segment-content').click();
    // <html>'s marker clears after half a second, so record that it was set rather than race the clear.
    await page.evaluate(() => {
      window.__paused = false;
      new MutationObserver(() => {
        if (document.documentElement.hasAttribute('data-sugg-paused')) window.__paused = true;
      }).observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-sugg-paused'],
      });
    });
    await page.keyboard.press('Enter');
    await expect(rowOf(page, first.segmentId).locator('.edit-panel.active')).toHaveCount(1);
    await expect.poll(() => page.evaluate(() => window.__paused)).toBe(true);
    expect(writes).toEqual([]);
  });
});
