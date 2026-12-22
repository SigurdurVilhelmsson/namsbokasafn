// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');
const { errorNotices, recordErrorNotices } = require('./helpers/error-notices');
const { setFilter } = require('./helpers/toolbar');
const segmentValidation = require('../public/js/segment-validation');

/**
 * IR-03 and IR-04 (Pass 1 design 2026-12-13): the confirm button ("Staðfesta MT") is grey while its row holds unsaved
 * text or its open box holds a new note or category, and Ctrl+Shift+Enter acts on the row the editor is in: in an open
 * box it confirms that row or says why not, and without one it never confirms a row the filters hide.
 *
 * READ-ONLY: nothing is written to the server. Every accept and every save is a route stub, and the unit GET is
 * rewritten on this page alone to seven rows of fixture m68664, with the server's edits and acceptances replaced by
 * the two planted here (an acceptance on one row, the reader's own rejected edit with a note on another; the
 * discussion window's test plants a third, a discuss edit, and stubs its thread). So no sibling spec's write can
 * move a row this spec presses on, and the stream's first row is always one of ours.
 * The last test also opens fixture m68663, reading only.
 */
const BOOK = '__e2e-fixture__';
const CHAPTER = '1';
const MODULE = 'm68664';
const OTHER_MODULE = 'm68663';
const MODULE_URL = `/api/segment-editor/${BOOK}/${CHAPTER}/${MODULE}`;
const OTHER_URL = `/api/segment-editor/${BOOK}/${CHAPTER}/${OTHER_MODULE}`;
const USER_ID = 88640;
const USERNAME = 'e2e-confirm-row';
const SUFFIX = ' prófun';
const STUB_SAVED = { success: true, editId: 1, updated: false, termWarnings: [], qaFindings: [] };
const KEY = 'Control+Shift+Enter';
const ACCEPT = '.btn-accept[data-mode="single"]';

// The approved texts, byte for byte (the design's Global Constraints), and the status line's text for one row (R7).
const NONE_SHOWN = 'Síurnar sýna enga fleiri óyfirfarna búta.';
const NOTE_NOT_CONFIRMED =
  'Ekkert var staðfest: flokkur/athugasemd fylgja ekki með staðfestingu, aðeins með breytingu á textanum.\n\nEf textinn er réttur eins og hann er, taktu flokkinn og athugasemdina út og staðfestu svo.';
const UNSAVED_ONE = '1 óvistuð breyting';

/** The note the planted edit carries, as the reader's own older edit stored it. */
const OLDER_NOTE = 'e2e older note';
const NEW_NOTE = 'e2e new note';

const rowOf = (page, segmentId) =>
  page.locator(`#segments-body tr[data-segment-id="${segmentId}"]`);
const noteOf = (row) => row.locator('.edit-panel.active input[id^="note-"]');
const categoryOf = (row) => row.locator('.edit-panel.active select[id^="cat-"]');
const cursorRow = (page) => page.locator('#segments-body tr.kbd-cursor');

/** Both background loads re-render the table; touch it only after they have. */
const backgroundLoads = (page, url = MODULE_URL) =>
  Promise.all([
    page.waitForResponse((r) => r.url().endsWith(`${url}/terms`)),
    page.waitForResponse((r) => r.url().endsWith(`${url}/repetitions`)),
  ]);

/**
 * Seven single-occurrence rows of the unit, each of which takes SUFFIX without a validation question: four paras and
 * a title the stream may confirm, a para planted as accepted, and a para planted with the reader's own rejected edit.
 */
async function chooseRows(page) {
  const res = await page.request.get(MODULE_URL);
  expect(res.ok()).toBe(true);
  const data = await res.json();
  const seen = new Map();
  for (const s of data.segments) seen.set(s.segmentId, (seen.get(s.segmentId) || 0) + 1);
  const ok = (s) => {
    if (seen.get(s.segmentId) !== 1 || !s.hasTranslation || !s.is) return false;
    const v = segmentValidation.validateStructure(s.en, s.is, `${s.is}${SUFFIX}`);
    return !v.blocked && !v.warnings;
  };
  const paras = data.segments.filter((s) => ok(s) && s.segmentType === 'para');
  const titles = data.segments.filter((s) => ok(s) && s.segmentType === 'title');
  expect(paras.length, 'six para rows that take the suffix').toBeGreaterThanOrEqual(6);
  expect(titles.length, 'one title row that takes the suffix').toBeGreaterThanOrEqual(1);
  return {
    a: paras[0],
    b: paras[1],
    c: paras[2],
    d: paras[3],
    title: titles[0],
    accepted: paras[4],
    rejected: paras[5],
  };
}

/** The reader's own edit of `seg`, rejected, with a category and a note: the confirm button is still offered. */
const ownRejectedEdit = (seg) => ({
  id: 987002,
  segment_id: seg.segmentId,
  status: 'rejected',
  editor_username: USERNAME,
  category: 'accuracy',
  editor_note: OLDER_NOTE,
  original_content: seg.is,
  edited_content: `${seg.is} (older)`,
  created_at: '2026-12-01 10:00:00',
  applied_at: null,
});

/** The edit planted on row d for the discussion window's test: the reader's own, marked "Ræða", with a topic. */
const DISCUSS_EDIT_ID = 987004;
const ownDiscussEdit = (seg) => ({
  id: DISCUSS_EDIT_ID,
  segment_id: seg.segmentId,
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
});

/**
 * Serve the unit, on every GET this page sends, as the seven rows with only the two planted states; with `discuss`,
 * a third: row d's discuss edit (its thread's replies are stubbed too).
 */
async function serveOwnRows(page, rows, { discuss = false } = {}) {
  const keep = new Set(Object.values(rows).map((s) => s.segmentId));
  if (discuss) {
    await page.route(`**/api/segment-editor/edit/${DISCUSS_EDIT_ID}/comments`, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ comments: [] }),
      })
    );
  }
  await page.route(`**${MODULE_URL}`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const json = await response.json();
    json.segments = json.segments.filter((s) => keep.has(s.segmentId));
    json.edits = { [rows.rejected.segmentId]: [ownRejectedEdit(rows.rejected)] };
    if (discuss) json.edits[rows.d.segmentId] = [ownDiscussEdit(rows.d)];
    json.acceptances = {
      [rows.accepted.segmentId]: {
        id: 987001,
        accepted_by_username: 'e2e-someone-else',
        accepted_at: '2026-12-01 10:00:00',
      },
    };
    json.otherPendingSegments = [];
    await route.fulfill({ response, json });
  });
}

/** Every accept POST, answered 200 with no `unit` (the page then reloads the unit), its body recorded. */
async function recordAccepts(page) {
  const posts = [];
  await page.route(`**${MODULE_URL}/accept`, async (route) => {
    posts.push(route.request().postDataJSON());
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true }),
    });
  });
  return posts;
}

/** The next save is answered (as saved, with no `unit`) only once the returned function is called. */
async function holdSave(page) {
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await page.route(
    `**${MODULE_URL}/edit`,
    async (route) => {
      await held;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(STUB_SAVED),
      });
    },
    { times: 1 }
  );
  return release;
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

async function openUnit(page) {
  const background = backgroundLoads(page);
  await page.goto(`/editor?book=${BOOK}&chapter=${CHAPTER}&module=${MODULE}`);
  await expect(page.locator('#editor-container')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#segments-body tr').first()).toBeVisible({ timeout: 10000 });
  await background;
}

/** Sign in, serve the seven rows (`discuss`: see serveOwnRows), record accepts and dialogs, open the unit. */
async function setUp(page, { discuss = false } = {}) {
  await loginAs(page, 'admin', USER_ID, { username: USERNAME });
  const rows = await chooseRows(page);
  await serveOwnRows(page, rows, { discuss });
  const posts = await recordAccepts(page);
  const dialogs = recordDialogs(page);
  await openUnit(page);
  return { rows, posts, dialogs };
}

/** Open the row's box through its Breyta; the box takes the focus. */
async function openBox(page, seg) {
  const row = rowOf(page, seg.segmentId);
  await pressInRow(row.locator('.btn-edit'));
  await expect(row.locator('.edit-panel.active')).toHaveCount(1);
  return row;
}

/** Move the focus out of every box, to the page itself. */
async function blurToBody(page) {
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
}

/** Press the key and wait until the one accept it sends is answered and the unit has reloaded. */
async function pressAndReload(page, posts) {
  const before = posts.length;
  const reloaded = backgroundLoads(page);
  await page.keyboard.press(KEY);
  await expect.poll(() => posts.length).toBe(before + 1);
  await reloaded;
}

/**
 * The control that gives a "nothing was sent" its meaning: a click on another row's confirm button sends its accept,
 * and once that one has been recorded, it must be the only one. A press before it that sent anything was sent first.
 */
async function controlClick(page, posts, seg) {
  const reloaded = backgroundLoads(page);
  await pressInRow(rowOf(page, seg.segmentId).locator(ACCEPT));
  await expect.poll(() => posts.length).toBeGreaterThan(0);
  await reloaded;
  expect(posts.map((p) => p.segmentId)).toEqual([seg.segmentId]);
}

test.describe('IR-03: the confirm button waits for unsaved text, a new note or a new category', () => {
  test('the confirm button is grey while its row holds typed text', async ({ page }) => {
    const { rows, posts } = await setUp(page);
    const a = await openBox(page, rows.a);
    await expect(a.locator(ACCEPT)).toBeEnabled();
    await a.locator('textarea').fill(`${rows.a.is}${SUFFIX}`);
    await expect(a.locator(ACCEPT)).toBeDisabled();
    await expect(rowOf(page, rows.b.segmentId).locator(ACCEPT)).toBeEnabled(); // control: another row's
    // Hætta við asks before it discards the text (recordDialogs answers yes), and frees the button.
    await a.getByRole('button', { name: 'Hætta við', exact: true }).click();
    await expect(a.locator('.edit-panel.active')).toHaveCount(0);
    await expect(a.locator(ACCEPT)).toBeEnabled();
    // Typed again and saved: grey while the save is on its way, free once it is answered.
    await openBox(page, rows.a);
    await a.locator('textarea').fill(`${rows.a.is}${SUFFIX}`);
    const release = await holdSave(page);
    const reloaded = backgroundLoads(page);
    await a.getByRole('button', { name: 'Vista', exact: true }).click();
    await expect(a.locator(ACCEPT)).toBeDisabled();
    release();
    await reloaded;
    await expect(a.locator(ACCEPT)).toBeEnabled();
    expect(posts).toEqual([]);
  });

  // R7, behind the grey button: the action itself refuses a row holding unsaved text, wherever it is called from
  // (the button is grey and the key stops first, so the page's own entry point is what reaches it here).
  test("the confirm button's action over typed text confirms nothing and says 1 óvistuð breyting", async ({
    page,
  }) => {
    const { rows, posts, dialogs } = await setUp(page);
    const a = await openBox(page, rows.a);
    await a.locator('textarea').fill(`${rows.a.is}${SUFFIX}`);
    await page.evaluate((id) => window.acceptSegmentAndAdvance(id), rows.a.segmentId);
    await expect(page.locator('#toast-container .toast', { hasText: UNSAVED_ONE })).toHaveText([
      UNSAVED_ONE,
    ]);
    await expect(page.locator('#toast-container .toast', { hasText: UNSAVED_ONE })).toHaveAttribute(
      'data-shown',
      '1'
    ); // once: the same text again adds no box (IR-18)
    expect(dialogs).toEqual([]);
    expect(await errorNotices(page)).toEqual([]); // nor an error notice (§C307 A2)
    await controlClick(page, posts, rows.b);
  });

  test('the confirm button is grey while the open box holds a new note or category', async ({
    page,
  }) => {
    const { rows } = await setUp(page);
    const a = await openBox(page, rows.a);
    const button = a.locator(ACCEPT);
    await expect(button).toBeEnabled();
    await noteOf(a).fill(NEW_NOTE);
    await expect(button).toBeDisabled();
    await noteOf(a).fill('');
    await expect(button).toBeEnabled();
    await categoryOf(a).selectOption('accuracy');
    await expect(button).toBeDisabled();
    await categoryOf(a).selectOption(''); // „Flokkur (valkvætt)"
    await expect(button).toBeEnabled();
  });

  test('Hætta við on a box holding only a new note frees the confirm button', async ({ page }) => {
    const { rows, dialogs } = await setUp(page);
    const a = await openBox(page, rows.a);
    await noteOf(a).fill(NEW_NOTE);
    await expect(a.locator(ACCEPT)).toBeDisabled();
    await a.getByRole('button', { name: 'Hætta við', exact: true }).click();
    await expect(a.locator('.edit-panel.active')).toHaveCount(0);
    await expect(a.locator(ACCEPT)).toBeEnabled();
    // The same with a new category, on a row of its own (the note above stays in its closed box).
    const b = await openBox(page, rows.b);
    await categoryOf(b).selectOption('style');
    await expect(b.locator(ACCEPT)).toBeDisabled();
    await b.getByRole('button', { name: 'Hætta við', exact: true }).click();
    await expect(b.locator('.edit-panel.active')).toHaveCount(0);
    await expect(b.locator(ACCEPT)).toBeEnabled();
    expect(dialogs).toEqual([]); // a box with no changed text closes without a question
    expect(await errorNotices(page)).toEqual([]); // nor an error notice (§C307 A2)
  });

  test('a note that stays in the box after Hætta við greys the button again when the box reopens', async ({
    page,
  }) => {
    const { rows, posts, dialogs } = await setUp(page);
    const a = await openBox(page, rows.a);
    await noteOf(a).fill(NEW_NOTE);
    await a.getByRole('button', { name: 'Hætta við', exact: true }).click();
    await expect(a.locator(ACCEPT)).toBeEnabled();
    await openBox(page, rows.a);
    // Hætta við resets the text only, so the note is still in the reopened box.
    await expect(noteOf(a)).toHaveValue(NEW_NOTE);
    await expect(a.locator(ACCEPT)).toBeDisabled();
    // ... and the key, from the reopened box (Breyta gave it the focus), says why it confirms nothing.
    await expect(a.locator('textarea')).toBeFocused();
    await page.keyboard.press(KEY);
    // Said in the page (§C307 A2), asking nothing.
    await expect.poll(() => errorNotices(page)).toEqual([NOTE_NOT_CONFIRMED]);
    expect(dialogs).toEqual([]);
    await controlClick(page, posts, rows.b);
  });

  test('a row whose save is on its way stays grey when its box is closed and the rows are redrawn', async ({
    page,
  }) => {
    const { rows, posts } = await setUp(page);
    const a = await openBox(page, rows.a);
    await a.locator('textarea').fill(`${rows.a.is}${SUFFIX}`);
    const release = await holdSave(page);
    const sent = page.waitForRequest((r) => r.url().endsWith(`${MODULE_URL}/edit`));
    await a.getByRole('button', { name: 'Vista', exact: true }).click();
    await sent;
    // Hætta við while the save is on its way (its question is answered yes): the row no longer holds the box's
    // text, only the save, so a redraw rebuilds it.
    await a.getByRole('button', { name: 'Hætta við', exact: true }).click();
    await expect(a.locator('.edit-panel.active')).toHaveCount(0);
    await expect(a.locator(ACCEPT)).toBeDisabled();
    await a.evaluate((tr) => tr.setAttribute('data-e2e-before-redraw', ''));
    // Another row's accept reloads the unit, and the reload redraws every row.
    await controlClick(page, posts, rows.b);
    await expect(rowOf(page, rows.a.segmentId)).not.toHaveAttribute('data-e2e-before-redraw', '');
    await expect(a.locator(ACCEPT)).toBeDisabled();
    const answered = page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/edit`));
    release();
    await answered;
    await expect(a.locator(ACCEPT)).toBeEnabled();
  });

  test('a row whose save is on its way stays grey when the background refresh redraws it in place', async ({
    page,
  }) => {
    const { rows } = await setUp(page);
    const { stats } = await (await page.request.get(MODULE_URL)).json();
    // Every term load after the unit opened (setUp waited for the first) gives row a term data that differs from
    // the first's (the glossary changed between the loads), so the in-place refresh after an accept redraws row a
    // where it stands.
    let termLoads = 0;
    await page.route(`**${MODULE_URL}/terms`, async (route) => {
      termLoads += 1;
      const response = await route.fetch();
      const json = await response.json();
      json.termMatches = { ...json.termMatches, [rows.a.segmentId]: [] };
      await route.fulfill({ response, json });
    });
    const a = await openBox(page, rows.a);
    await a.locator('textarea').fill(`${rows.a.is}${SUFFIX}`);
    const release = await holdSave(page);
    const sent = page.waitForRequest((r) => r.url().endsWith(`${MODULE_URL}/edit`));
    await a.getByRole('button', { name: 'Vista', exact: true }).click();
    await sent;
    await a.getByRole('button', { name: 'Hætta við', exact: true }).click();
    await expect(a.locator('.edit-panel.active')).toHaveCount(0);
    await expect(a.locator(ACCEPT)).toBeDisabled();
    await a.evaluate((tr) => tr.setAttribute('data-e2e-before-redraw', ''));
    // Row b's accept is answered with its row (`unit`), as the server answers: no reload, and a background refresh.
    await page.route(`**${MODULE_URL}/accept`, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          unit: {
            book: BOOK,
            chapter: CHAPTER,
            moduleId: MODULE,
            segmentIds: [rows.b.segmentId],
            edits: {},
            acceptances: {
              [rows.b.segmentId]: {
                id: 987003,
                accepted_by_username: USERNAME,
                accepted_at: '2026-12-13 10:00:00',
              },
            },
            suggestions: {},
            stats,
            otherPendingSegments: [],
          },
        }),
      })
    );
    const refreshed = page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/terms`));
    await pressInRow(rowOf(page, rows.b.segmentId).locator(ACCEPT));
    await expect(rowOf(page, rows.b.segmentId).locator('.edit-status.accepted')).toBeVisible();
    await refreshed;
    expect(termLoads).toBe(1); // the in-place refresh, not a reload
    await expect(rowOf(page, rows.a.segmentId)).not.toHaveAttribute('data-e2e-before-redraw', '');
    await expect(a.locator(ACCEPT)).toBeDisabled();
    const answered = page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/edit`));
    release();
    await answered;
  });
});

test.describe('IR-04: Ctrl+Shift+Enter acts on the row you are in', () => {
  test('the key in an open unchanged box confirms that row', async ({ page }) => {
    const { rows, posts } = await setUp(page);
    // The highlight first, with no box open: one press paints it on the stream's first row.
    await page.keyboard.press(KEY);
    await expect(cursorRow(page)).toHaveCount(1);
    const highlighted = await cursorRow(page).getAttribute('data-segment-id');
    expect(posts).toEqual([]);
    const inBox = [rows.a, rows.b].find((s) => s.segmentId !== highlighted);
    await openBox(page, inBox);
    await pressAndReload(page, posts);
    expect(posts.map((p) => [p.segmentId, p.acceptOrigin])).toEqual([
      [inBox.segmentId, 'keyboard-stream'],
    ]);
  });

  test('the key over typed text confirms nothing and says 1 óvistuð breyting', async ({ page }) => {
    const { rows, posts, dialogs } = await setUp(page);
    const a = await openBox(page, rows.a);
    await a.locator('textarea').fill(`${rows.a.is}${SUFFIX}`);
    await page.keyboard.press(KEY);
    await expect(page.locator('#toast-container .toast', { hasText: UNSAVED_ONE })).toHaveText([
      UNSAVED_ONE,
    ]);
    await expect(page.locator('#toast-container .toast', { hasText: UNSAVED_ONE })).toHaveAttribute(
      'data-shown',
      '1'
    ); // once: the same text again adds no box (IR-18)
    await expect(cursorRow(page)).toHaveCount(0); // it never falls through to the stream
    expect(dialogs).toEqual([]);
    expect(await errorNotices(page)).toEqual([]); // nor an error notice (§C307 A2)
    await controlClick(page, posts, rows.b);
  });

  test('the key with a new note confirms nothing and says why', async ({ page }) => {
    const { rows, posts, dialogs } = await setUp(page);
    const notices = await recordErrorNotices(page);
    const a = await openBox(page, rows.a);
    await noteOf(a).fill(NEW_NOTE); // the focus stays in the note
    await page.keyboard.press(KEY);
    // Said in the page (§C307 A2), asking nothing.
    await expect.poll(() => notices).toEqual([NOTE_NOT_CONFIRMED]);
    expect(dialogs).toEqual([]);
    // The same with a new category instead of a note, pressed from the category list.
    await noteOf(a).fill('');
    await categoryOf(a).selectOption('readability');
    await categoryOf(a).focus();
    await page.keyboard.press(KEY);
    // Said again, and drawn again: one notice on screen, the repeat in place of the first (showError).
    await expect.poll(() => notices).toEqual([NOTE_NOT_CONFIRMED, NOTE_NOT_CONFIRMED]);
    expect(await errorNotices(page)).toEqual([NOTE_NOT_CONFIRMED]);
    expect(dialogs).toEqual([]);
    await expect(cursorRow(page)).toHaveCount(0);
    await controlClick(page, posts, rows.b);
  });

  test('after removing the note and the category, the key confirms', async ({ page }) => {
    const { rows, posts, dialogs } = await setUp(page);
    const a = await openBox(page, rows.a);
    await noteOf(a).fill(NEW_NOTE);
    await categoryOf(a).selectOption('readability');
    await noteOf(a).fill('');
    await categoryOf(a).selectOption(''); // „Flokkur (valkvætt)"
    await a.locator('textarea').focus();
    await pressAndReload(page, posts);
    expect(posts.map((p) => [p.segmentId, p.acceptOrigin])).toEqual([
      [rows.a.segmentId, 'keyboard-stream'],
    ]);
    expect(dialogs).toEqual([]);
    expect(await errorNotices(page)).toEqual([]); // nor an error notice (§C307 A2)
  });

  // Guard: its mutant decides the category by `option.selected !== option.defaultSelected`, the trap R8 names (a
  // placeholder with no `selected` attribute is selected but not defaultSelected, in every untouched fresh box).
  test('an untouched fresh box is confirmed by the key', async ({ page }) => {
    const { rows, posts, dialogs } = await setUp(page);
    await openBox(page, rows.a);
    await pressAndReload(page, posts);
    expect(posts.map((p) => [p.segmentId, p.acceptOrigin])).toEqual([
      [rows.a.segmentId, 'keyboard-stream'],
    ]);
    expect(dialogs).toEqual([]);
    expect(await errorNotices(page)).toEqual([]); // nor an error notice (§C307 A2)
  });

  // Guard: its mutant compares the note with '' instead of with its defaultValue.
  test("a note left as the editor's own older edit filled it in does not stop the key", async ({
    page,
  }) => {
    const { rows, posts, dialogs } = await setUp(page);
    const row = rowOf(page, rows.rejected.segmentId);
    await expect(row.locator('.edit-status.rejected')).toBeVisible(); // the planted state is drawn
    await expect(row.locator(ACCEPT)).toBeEnabled();
    await openBox(page, rows.rejected);
    await expect(noteOf(row)).toHaveValue(OLDER_NOTE); // pre-filled from the reader's own edit
    await expect(categoryOf(row)).toHaveValue('accuracy');
    await expect(row.locator(ACCEPT)).toBeEnabled();
    await pressAndReload(page, posts);
    expect(posts.map((p) => [p.segmentId, p.acceptOrigin])).toEqual([
      [rows.rejected.segmentId, 'keyboard-stream'],
    ]);
    expect(dialogs).toEqual([]);
    expect(await errorNotices(page)).toEqual([]); // nor an error notice (§C307 A2)
  });

  test('the key in a box whose row offers no confirm button does nothing', async ({ page }) => {
    const { rows, posts, dialogs } = await setUp(page);
    const row = rowOf(page, rows.accepted.segmentId);
    await expect(row.locator('.edit-status.accepted')).toBeVisible();
    await expect(row.locator(ACCEPT)).toHaveCount(0);
    await openBox(page, rows.accepted);
    await noteOf(row).fill(NEW_NOTE); // R9's step (1) comes before R8: no message about the note either
    await page.keyboard.press(KEY);
    await expect(cursorRow(page)).toHaveCount(0); // and no highlight painted elsewhere
    await controlClick(page, posts, rows.b);
    expect(dialogs).toEqual([]);
    expect(await errorNotices(page)).toEqual([]); // nor an error notice (§C307 A2)
  });

  test('a highlight on a row the filters hide moves, and the next press confirms', async ({
    page,
  }) => {
    const { rows, posts } = await setUp(page);
    const typeOf = new Map(Object.values(rows).map((s) => [s.segmentId, s.segmentType]));
    await page.keyboard.press(KEY);
    await expect(cursorRow(page)).toHaveCount(1);
    const hidden = await cursorRow(page).getAttribute('data-segment-id');
    // Show only the other type: the highlighted row leaves the table, and a row the stream may confirm stays.
    const shown = typeOf.get(hidden) === 'para' ? 'title' : 'para';
    await setFilter(page, 'type', shown);
    await expect(rowOf(page, hidden)).toHaveCount(0);
    await page.keyboard.press(KEY);
    await expect(cursorRow(page)).toHaveCount(1); // moved to a drawn row ...
    const moved = await cursorRow(page).getAttribute('data-segment-id');
    expect(moved).not.toBe(hidden);
    expect(typeOf.get(moved)).toBe(shown);
    expect(posts).toEqual([]); // ... and confirmed nothing (the next POST, below, must be the first)
    await pressAndReload(page, posts);
    expect(posts.map((p) => [p.segmentId, p.acceptOrigin])).toEqual([[moved, 'keyboard-stream']]);
  });

  // The stream sees a row only while its confirm button would be enabled, so a box holding a new note, with the
  // focus outside it, is never confirmed by the key (the note would go with the pane) and never takes the highlight.
  test("with the focus outside a box holding a new note, the key does not confirm that box's row", async ({
    page,
  }) => {
    const { rows, posts, dialogs } = await setUp(page);
    await page.keyboard.press(KEY); // no box: paints the highlight on the stream's first row
    await expect(cursorRow(page)).toHaveCount(1);
    const id = await cursorRow(page).getAttribute('data-segment-id');
    const seg = Object.values(rows).find((s) => s.segmentId === id);
    const row = await openBox(page, seg);
    await noteOf(row).fill(NEW_NOTE);
    await expect(row.locator(ACCEPT)).toBeDisabled();
    await blurToBody(page);
    await page.keyboard.press(KEY);
    await expect(cursorRow(page)).toHaveCount(1);
    await expect(cursorRow(page)).not.toHaveAttribute('data-segment-id', id); // the highlight left the row
    await expect(row.locator('.edit-panel.active')).toHaveCount(1); // the box is still open ...
    await expect(noteOf(row)).toHaveValue(NEW_NOTE); // ... with the note in it
    expect(dialogs).toEqual([]); // R8's alert is for a press in the box only
    expect(await errorNotices(page)).toEqual([]); // nor an error notice (§C307 A2)
    await controlClick(page, posts, rows.b.segmentId === id ? rows.c : rows.b);
  });

  test('the highlight never lands on a row whose box holds a new note', async ({ page }) => {
    const { rows, posts } = await setUp(page);
    // The stream's first row in the table: the row the first press would paint.
    const order = await page
      .locator('#segments-body tr[data-segment-id]')
      .evaluateAll((trs) => trs.map((tr) => tr.getAttribute('data-segment-id')));
    const targets = [rows.a, rows.b, rows.c, rows.d, rows.title].map((s) => s.segmentId);
    const first = order.find((id) => targets.includes(id));
    const seg = Object.values(rows).find((s) => s.segmentId === first);
    const row = await openBox(page, seg);
    await noteOf(row).fill(NEW_NOTE);
    await blurToBody(page);
    await page.keyboard.press(KEY); // no highlight yet: the press paints one, past the row with the note
    await expect(cursorRow(page)).toHaveCount(1);
    await expect(cursorRow(page)).not.toHaveAttribute('data-segment-id', first);
    expect(posts).toEqual([]);
    await expect(noteOf(row)).toHaveValue(NEW_NOTE);
  });

  test('when the filters hide every row left, the key says so', async ({ page }) => {
    const { rows, posts } = await setUp(page);
    await setFilter(page, 'status', 'accepted'); // only the planted accepted row is drawn
    await expect(page.locator(`#segments-body ${ACCEPT}`)).toHaveCount(0);
    await page.keyboard.press(KEY);
    await expect(page.locator('#toast-container .toast', { hasText: NONE_SHOWN })).toHaveText([
      NONE_SHOWN,
    ]);
    await expect(page.locator('#toast-container .toast', { hasText: NONE_SHOWN })).toHaveAttribute(
      'data-shown',
      '1'
    ); // once: the same text again adds no box (IR-18)
    await expect(cursorRow(page)).toHaveCount(0);
    await setFilter(page, 'status', 'all');
    await controlClick(page, posts, rows.b);
  });

  // The discussion window is a modal <dialog> over the table: the highlighted row is behind it, out of sight, so the
  // key confirms nothing while it is open, as under the version history (§C262).
  test('the key with the discussion window open confirms nothing', async ({ page }) => {
    const { rows, posts, dialogs } = await setUp(page, { discuss: true });
    await page.keyboard.press(KEY); // no box: paints the highlight on the stream's first row
    await expect(cursorRow(page)).toHaveCount(1);
    const highlighted = String(await cursorRow(page).getAttribute('data-segment-id'));
    await rowOf(page, rows.d.segmentId).locator('.btn-thread').click();
    const dialog = page.locator('#discussion-dialog');
    await expect(dialog).toBeVisible();
    // The control that the setup is live: the focus is in the window, in no box.
    expect(await page.evaluate(() => !!document.activeElement?.closest('dialog[open]'))).toBe(true);

    await page.keyboard.press(KEY);
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    );
    expect(posts).toEqual([]);
    await expect(dialog).toBeVisible();
    await expect(cursorRow(page)).toHaveAttribute('data-segment-id', highlighted);

    // Control, and the wait for the assertion: closed again, the same press confirms the highlighted row. Had the
    // press above confirmed it, its request would have gone first, and this press would confirm the next row.
    await page.locator('#discussion-close').click();
    await expect(dialog).toBeHidden();
    await blurToBody(page);
    await pressAndReload(page, posts);
    expect(posts.map((p) => [p.segmentId, p.acceptOrigin])).toEqual([
      [highlighted, 'keyboard-stream'],
    ]);
    expect(dialogs).toEqual([]);
    expect(await errorNotices(page)).toEqual([]); // nor an error notice (§C307 A2)
  });

  test('a held key confirms one row', async ({ page }) => {
    const { posts } = await setUp(page);
    await page.keyboard.press(KEY);
    await expect(cursorRow(page)).toHaveCount(1);
    const highlighted = await cursorRow(page).getAttribute('data-segment-id');
    // Control on the instrument: the page sees the second and third Enter as repeats.
    await page.evaluate(() => {
      window.__enterRepeats = [];
      document.addEventListener(
        'keydown',
        (e) => {
          if (e.key === 'Enter') window.__enterRepeats.push(e.repeat);
        },
        true
      );
    });
    const reloaded = backgroundLoads(page);
    await page.keyboard.down('Control');
    await page.keyboard.down('Shift');
    await page.keyboard.down('Enter');
    await page.keyboard.down('Enter');
    await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await page.keyboard.up('Shift');
    await page.keyboard.up('Control');
    expect(await page.evaluate(() => window.__enterRepeats)).toEqual([false, true, true]);
    await expect.poll(() => posts.length).toBeGreaterThan(0);
    await reloaded;
    expect(posts.map((p) => p.segmentId)).toEqual([highlighted]);
  });

  // Guard (Review Focus 3): leaving the unit does not empty the set of saves in flight, and the next unit's rows are
  // never in it. Its mutant keys the grey state on whether ANY save is in flight (`savesInFlight.size > 0`).
  test("after leaving with a save in flight, the next unit's buttons are enabled", async ({
    page,
  }) => {
    const { rows } = await setUp(page);
    const a = await openBox(page, rows.a);
    await a.locator('textarea').fill(`${rows.a.is}${SUFFIX}`);
    const release = await holdSave(page);
    const sent = page.waitForRequest((r) => r.url().endsWith(`${MODULE_URL}/edit`));
    await a.getByRole('button', { name: 'Vista', exact: true }).click();
    await sent;
    await expect(a.locator(ACCEPT)).toBeDisabled();
    await page.locator('#btn-back').click(); // a text whose save is on its way is not lost: Back asks nothing
    const background = backgroundLoads(page, OTHER_URL);
    await page.locator(`.module-card[data-module-id="${OTHER_MODULE}"]`).click();
    await background;
    const buttons = page.locator(`#segments-body ${ACCEPT}`);
    expect(await buttons.count()).toBeGreaterThan(0);
    await expect(page.locator(`#segments-body ${ACCEPT}:disabled`)).toHaveCount(0);
    // The save's answer arrives in the other unit: still none grey.
    const answered = page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/edit`));
    release();
    await answered;
    await expect(page.locator(`#segments-body ${ACCEPT}:disabled`)).toHaveCount(0);
    expect(await buttons.count()).toBeGreaterThan(0);
  });
});
