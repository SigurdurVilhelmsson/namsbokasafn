// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');
const { errorNotices } = require('./helpers/error-notices');
const { openMenu } = require('./helpers/toolbar');

/**
 * IR-06 (Pass 1 design 2026-12-13): Escape closes the lookup list, then the term box, and only then reaches the pane;
 * and it never reaches past an open window (the version history, the discussion dialog) to the row behind it.
 *
 * It runs on efnafraedi-2e's m68664, where seed-fixture.js plants the glossary terms ('toys', 'ancestors') a term box
 * needs; term-popup.spec.js reads the same unit. It saves, accepts and reviews nothing: no test presses Vista or a
 * confirm button, and the version list and the thread are stubs. The unit GET is rewritten on this page alone, so every
 * row is virgin (no edits, no acceptances) whatever a sibling spec has written, and the one discuss edit the thread
 * test needs is planted there. The unit GETs (the page's and the test's own) still reach the server, which records a
 * served version (`served_text_versions`) of any text it has not served before. User id 88650 is this spec's alone.
 */
const BOOK = 'efnafraedi-2e';
const CHAPTER = '1';
const MODULE = 'm68664';
const MODULE_URL = `/api/segment-editor/${BOOK}/${CHAPTER}/${MODULE}`;
const USER_ID = 88650;
const USERNAME = 'e2e-escape-order';
const SUFFIX = ' prófun';
const NOTE = 'e2e escape note';
const DISCUSS_EDIT_ID = 987101;
const ACCEPT = '.btn-accept[data-mode="single"]';

const rowOf = (page, segmentId) =>
  page.locator(`#segments-body tr[data-segment-id="${segmentId}"]`);

/** Both background loads re-render the table; touch it only after they have. */
const backgroundLoads = (page) =>
  Promise.all([
    page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/terms`)),
    page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/repetitions`)),
  ]);

/**
 * Serve the unit, on every GET this page sends, with no edits and no acceptances; with `discussOn`, one discuss edit
 * of this reader's own on that row. Resolves to the served rows' ids, read once.
 */
async function serveVirgin(page, discussOn) {
  await page.route(`**${MODULE_URL}`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const json = await response.json();
    json.edits = {};
    json.acceptances = {};
    json.otherPendingSegments = [];
    const seg = discussOn && json.segments.find((s) => s.segmentId === discussOn);
    if (seg) {
      json.edits[discussOn] = [
        {
          id: DISCUSS_EDIT_ID,
          segment_id: discussOn,
          status: 'discuss',
          editor_username: USERNAME,
          reviewer_username: 'e2e-reviewer',
          reviewer_note: 'e2e topic',
          category: null,
          editor_note: null,
          original_content: seg.is,
          edited_content: `${seg.is} (older)`,
          created_at: '2026-12-01 10:00:00',
          applied_at: null,
        },
      ];
    }
    await route.fulfill({ response, json });
  });
  await page.route(`**${MODULE_URL}/versions`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ versions: [] }),
    })
  );
  await page.route(`**/api/segment-editor/edit/${DISCUSS_EDIT_ID}/comments`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ comments: [] }),
    })
  );
}

/** Rows of the unit that take a typed suffix, read once from the server, none of them written to. */
async function textRows(page) {
  const res = await page.request.get(MODULE_URL);
  expect(res.ok()).toBe(true);
  const data = await res.json();
  return data.segments.filter((s) => s.hasTranslation && s.is && s.segmentType === 'para');
}

/** Every dialog's message, each accepted. */
function recordDialogs(page) {
  const dialogs = [];
  page.on('dialog', (d) => {
    dialogs.push(d.message());
    d.accept().catch(() => {});
  });
  return dialogs;
}

async function setUp(page, { discuss = false } = {}) {
  await loginAs(page, 'admin', USER_ID, { username: USERNAME });
  const rows = await textRows(page);
  expect(rows.length, 'rows to choose from').toBeGreaterThan(8);
  const discussRow = rows[6];
  await serveVirgin(page, discuss ? discussRow.segmentId : null);
  const dialogs = recordDialogs(page);
  const background = backgroundLoads(page);
  await page.goto(`/editor?book=${BOOK}&chapter=${CHAPTER}&module=${MODULE}`);
  await expect(page.locator('#editor-container')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#segments-body tr').first()).toBeVisible({ timeout: 10000 });
  await background;
  return { rows, discussRow, dialogs };
}

/** The row that carries a highlighted term (the fixture's seeded 'toys'), its box open. */
async function openTermRow(page) {
  const row = page.locator('#segments-body tr', { has: page.locator('.term-highlight') }).first();
  await expect(row.locator('.term-highlight').first()).toBeVisible({ timeout: 15000 });
  await pressInRow(row.locator('.btn-edit'));
  await expect(row.locator('.edit-panel.active')).toHaveCount(1);
  return row;
}

test.describe('IR-06 Escape order', () => {
  test('Escape closes the term box and leaves the typed row alone', async ({ page }) => {
    const { dialogs } = await setUp(page);
    const row = await openTermRow(page);
    const textarea = row.locator('textarea');
    const typed = `${await textarea.inputValue()}${SUFFIX}`;
    await textarea.fill(typed);
    await row.locator('.col-en .term-highlight').first().click();
    const popup = page.locator('#term-popup');
    await expect(popup).toHaveClass(/active/);

    await page.keyboard.press('Escape');
    await expect(popup).not.toHaveClass(/active/);
    expect(dialogs).toEqual([]);
    expect(await errorNotices(page)).toEqual([]); // nor an error notice (§C307 A2)
    await expect(textarea).toHaveValue(typed);
    await expect(row.locator('.edit-panel.active')).toHaveCount(1);

    // The next Escape is today's: the pane holds unsaved text, so the editor asks before closing it.
    const question = await page.evaluate(() => UI.confirm.discardChanges);
    await page.keyboard.press('Escape');
    await expect.poll(() => dialogs).toEqual([question]);
    await expect(row.locator('.edit-panel.active')).toHaveCount(0);
  });

  test('Escape with the history open does not touch the row', async ({ page }) => {
    const { dialogs } = await setUp(page);
    const row = await openTermRow(page);
    await row.locator('textarea').fill(`${await row.locator('textarea').inputValue()}${SUFFIX}`);
    await openMenu(page, 'manage');
    await page.locator('#btn-history').click();
    const overlay = page.locator('#vh-overlay');
    await expect(overlay).toHaveClass(/active/);

    await page.keyboard.press('Escape');
    // Give a (wrong) handler its turn before reading what it left.
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    );
    expect(dialogs).toEqual([]);
    expect(await errorNotices(page)).toEqual([]); // nor an error notice (§C307 A2)
    await expect(row.locator('.edit-panel.active')).toHaveCount(1);
    await expect(overlay).toHaveClass(/active/);
  });

  test('Escape in the discussion window closes only the window', async ({ page }) => {
    const { discussRow, dialogs } = await setUp(page, { discuss: true });
    const row = rowOf(page, discussRow.segmentId);
    await pressInRow(row.locator('.btn-edit'));
    await expect(row.locator('.edit-panel.active')).toHaveCount(1);
    await row.locator('textarea').fill(`${discussRow.is}${SUFFIX}`);
    await row.locator('.btn-thread').click();
    const dialog = page.locator('#discussion-dialog');
    await expect(dialog).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    expect(dialogs).toEqual([]);
    expect(await errorNotices(page)).toEqual([]); // nor an error notice (§C307 A2)
    await expect(row.locator('.edit-panel.active')).toHaveCount(1);
    await expect(row.locator('textarea')).toHaveValue(`${discussRow.is}${SUFFIX}`);
  });

  test('the lookup list, then its menu, then the term box, then the pane', async ({ page }) => {
    const { dialogs } = await setUp(page);
    await page.route('**/api/segment-editor/terminology/lookup*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ terms: [{ en: 'toys', is: 'leikföng', source: 'e2e' }] }),
      })
    );
    const row = await openTermRow(page);
    // The pane holds a new note and no changed text, so its confirm button is grey while the box is open.
    const note = row.locator('.edit-panel.active input[id^="note-"]');
    await note.fill(NOTE);
    await expect(row.locator(ACCEPT)).toBeDisabled();

    // §C307 B1: the lookup stands in the Leita menu, which Escape closes after the list.
    const menu = await openMenu(page, 'search');
    const lookup = page.locator('#term-lookup');
    const list = page.locator('#term-lookup-results');
    await lookup.fill('toy');
    await expect(list).toHaveClass(/active/);

    await page.keyboard.press('Escape');
    await expect(list).not.toHaveClass(/active/);
    await expect(menu).toBeVisible();
    await expect(row.locator('.edit-panel.active')).toHaveCount(1);

    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(row.locator('.edit-panel.active')).toHaveCount(1);
    await expect(note).toHaveValue(NOTE);

    await row.locator('.col-en .term-highlight').first().click();
    const popup = page.locator('#term-popup');
    await expect(popup).toHaveClass(/active/);

    await page.keyboard.press('Escape');
    await expect(popup).not.toHaveClass(/active/);
    await expect(row.locator('.edit-panel.active')).toHaveCount(1);
    await expect(note).toHaveValue(NOTE);

    await page.keyboard.press('Escape');
    await expect(row.locator('.edit-panel.active')).toHaveCount(0);
    expect(dialogs).toEqual([]);
    expect(await errorNotices(page)).toEqual([]); // nor an error notice (§C307 A2)
    // Closing the pane drops the new note, so the row's confirm button is offered again.
    await expect(row.locator(ACCEPT)).toBeEnabled();
  });
});
