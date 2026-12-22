// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');
const { openMenu, setFilter } = require('./helpers/toolbar');
const segmentValidation = require('../public/js/segment-validation');

/**
 * G1.21 + s25 (spec docs/superpowers/specs/2026-11-28-g121-in-place-rows-and-unit-review-design.md §10, §12): rows
 * that update in place, Ctrl+Enter, and the unit review bar, run in a real browser against the real server.
 *
 * WHERE IT RUNS, AND WHY THIS SPEC OWNS ITS UNITS.
 *   - The fixture book's unit m68670 (a copy of chemistry's ch01 m68670: EN, MT, structure and manifest). The review
 *     bar acts on every waiting edit shown in a unit, so in a unit another spec writes, "Samþykkja allar" would
 *     approve that spec's pending edits and break it, and its counts and "next row" would depend on timing. The
 *     fixture book held only m68663 and m68664, both written by many specs, so this unit was added for this spec
 *     alone. No other spec may write to it.
 *   - efnafraedi-2e chapter 3 unit m68704, for the one case that needs a book refusing self-approval (plan ruling
 *     6 keeps the rest on the fixture book). No other spec names it, and no seeded login is assigned chapter 3, so
 *     nobody's serve opens it. But segment-editor.spec.js's book-wide propagation does write a pending edit into
 *     it, so that test isolates its own row (see its describe). Like every chemistry study unit it carries a
 *     committed study-freeze marker, so its save writes no MT edit-lock marker.
 *
 * WHO. The fixture book is closed to everyone but admins for writes (editorScope, G1.13 spec §6.1), and an admin
 * may approve there, their own edit included (the book is not on SELF_APPROVAL_REFUSED_BOOKS). So the fixture-book
 * actors are two ADMINS with per-run ids and distinct usernames: the page tells one person's edit from another's by
 * username, which defaults to one per role. The chemistry case uses two head editors, as the rule is about them.
 *
 * Every test fails on an uncaught page error: this is the first time the browser half of G1.21 + s25 runs.
 */

const BOOK = '__e2e-fixture__';
const CHAPTER = '1';
const MODULE = 'm68670';
const UNIT = { book: BOOK, chapter: CHAPTER, moduleId: MODULE };
const MODULE_URL = unitUrl(UNIT);
const API = '/api/segment-editor';

const RUN_ID = Date.now();
const SUFFIX = ` e2e-ur-${RUN_ID}`;
const ADMIN_A = { id: 66000 + (RUN_ID % 1000), username: `e2e-unit-review-a-${RUN_ID}` };
const ADMIN_B = { id: 67000 + (RUN_ID % 1000), username: `e2e-unit-review-b-${RUN_ID}` };

function unitUrl({ book, chapter, moduleId }) {
  return `/api/segment-editor/${book}/${chapter}/${moduleId}`;
}

const rowOf = (page, segmentId) =>
  page.locator(`#segments-body tr[data-segment-id="${segmentId}"]`);
const pathOf = (url) => new URL(url).pathname;

/** Sign the page's context in as an admin with its own id and username. */
async function signInAdmin(page, who) {
  await loginAs(page, 'admin', who.id, { username: who.username });
}

async function getUnit(request, url = MODULE_URL) {
  const res = await request.get(url);
  const raw = await res.text();
  expect(res.status(), `GET ${url} → ${res.status()}: ${raw}`).toBe(200);
  return JSON.parse(raw);
}

/**
 * Rows of the unit that no edit or acceptance has touched, in module order, whose text is plain (no bracket marker)
 * and takes the run's suffix without a structural warning. Read from the server's GET, so a row an earlier test took
 * is never chosen again.
 */
function virginRows(data) {
  return data.segments.filter((s) => {
    const check = segmentValidation.validateStructure(s.en, s.is, `${s.is}${SUFFIX}`);
    return (
      s.hasTranslation &&
      s.is &&
      !/[[\]]/.test(s.en + s.is) &&
      /^[0-9a-f]{64}$/.test(s.baseSha256 || '') &&
      !(data.edits[s.segmentId] || []).length &&
      !data.acceptances[s.segmentId] &&
      !check.blocked &&
      !check.warnings
    );
  });
}

/** Save an edit through the API, as the signed-in user; asserts 200 and returns the answer. */
async function apiSave(request, seg, editedContent, extra = {}, url = MODULE_URL) {
  const res = await request.post(`${url}/edit`, {
    data: {
      segmentId: seg.segmentId,
      originalContent: seg.is,
      editedContent,
      category: 'readability',
      baseSha256: seg.baseSha256,
      ...extra,
    },
  });
  const raw = await res.text();
  expect(res.status(), `POST ${url}/edit on ${seg.segmentId} → ${res.status()}: ${raw}`).toBe(200);
  return JSON.parse(raw);
}

/** Record every unit GET the page itself sends (the editor's loadModule); a query string would still count. */
function countUnitGets(page, url = MODULE_URL) {
  const gets = [];
  page.on('request', (r) => {
    if (r.method() === 'GET' && pathOf(r.url()) === url) gets.push(r.url());
  });
  return gets;
}

/** Collect uncaught page errors; each test asserts there were none. */
function collectPageErrors(page) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
}

/** The next POST the page sends to `path` (exact pathname). Call before the click. */
function nextPost(page, path) {
  return page.waitForResponse((r) => r.request().method() === 'POST' && pathOf(r.url()) === path);
}

/**
 * Open the unit from a deep link and wait for its two background loads (/terms, /repetitions), each of which
 * re-renders the table, so no redraw is still to come when the test acts. `reviews` opens it as "Yfirlestrar"'s link
 * does: only the pending edits are shown.
 */
async function openUnit(page, { unit = UNIT, reviews = false, waitRow }) {
  const url = unitUrl(unit);
  const background = Promise.all([
    page.waitForResponse((r) => pathOf(r.url()) === `${url}/terms`),
    page.waitForResponse((r) => pathOf(r.url()) === `${url}/repetitions`),
  ]);
  await page.goto(
    `/editor?book=${unit.book}&chapter=${unit.chapter}&module=${unit.moduleId}` +
      (reviews ? '&view=reviews' : '')
  );
  await expect(page.locator('#editor-container')).toBeVisible({ timeout: 15000 });
  await expect(rowOf(page, waitRow)).toBeVisible({ timeout: 15000 });
  await background;
}

/** Open a row's pane, type `text`, and press Vista; returns the save's response. */
async function saveInPane(page, segmentId, text) {
  const row = rowOf(page, segmentId);
  await pressInRow(row.locator('.btn-edit'));
  await row.locator('textarea').fill(text);
  const saved = nextPost(page, `${MODULE_URL}/edit`);
  await row.getByRole('button', { name: 'Vista', exact: true }).click();
  return saved;
}

const statusOf = (page, segmentId) => rowOf(page, segmentId).locator('.edit-status').first();
const toast = (page, text) => page.locator('#toast-container .toast', { hasText: text });
/** The stat chip whose label is exactly `label` ("samþykkt", "staðfest"), and so its number alone. */
const statChip = (page, label) =>
  page
    .locator('#stats-bar .stat-chip')
    .filter({ hasText: new RegExp(`^\\s*\\d+\\s+${label}\\s*$`) });

// §C262: the hint on an unchanged pane in a unit served from MT (the fixture unit is). Chemistry's Fable wording is
// pinned in ui-strings.test.js.
const HINT_MT =
  'Textinn er óbreyttur — engin breyting er vistuð. ' +
  'Ef vélþýðingin er rétt eins og hún er, ýttu á Ctrl+Shift+Enter til að staðfesta hana.';

test.describe.serial('G1.21 + s25: rows in place and the unit review (fixture m68670)', () => {
  test('save, accept and approve make no unit GET; opening the unit makes one', async ({
    page,
  }) => {
    await signInAdmin(page, ADMIN_A);
    const data = await getUnit(page.request);
    const [saveRow, acceptRow] = virginRows(data);
    expect(saveRow && acceptRow).toBeTruthy();
    const handledBefore = data.segments.filter(
      (s) => (data.edits[s.segmentId] || []).length > 0 || data.acceptances[s.segmentId]
    ).length;

    const errors = collectPageErrors(page);
    const gets = countUnitGets(page);
    const termsGets = countUnitGets(page, `${MODULE_URL}/terms`);
    await openUnit(page, { waitRow: saveRow.segmentId });
    expect(gets, 'control: opening the unit fetches it once').toHaveLength(1);

    // Save.
    const saved = await saveInPane(page, saveRow.segmentId, `${saveRow.is}${SUFFIX}`);
    expect(saved.status(), await saved.text()).toBe(200);
    const editId = (await saved.json()).editId;
    await expect(statusOf(page, saveRow.segmentId)).toHaveText('Bíður');
    await expect(rowOf(page, saveRow.segmentId)).toHaveAttribute(
      'data-displayed-edit-id',
      String(editId)
    );

    // Accept another row's MT.
    const accepted = nextPost(page, `${MODULE_URL}/accept`);
    await pressInRow(rowOf(page, acceptRow.segmentId).locator('.btn-accept'));
    expect((await accepted).status()).toBe(200);
    await expect(rowOf(page, acceptRow.segmentId).locator('.edit-status.accepted')).toHaveCount(1);

    // Approve the saved edit by its row's ✓ (an admin may approve their own edit in this book).
    const approved = nextPost(page, `${API}/edit/${editId}/approve`);
    await rowOf(page, saveRow.segmentId).locator('.btn-approve').click();
    const approvedRes = await approved;
    expect(approvedRes.status(), await approvedRes.text()).toBe(200);
    await expect(statusOf(page, saveRow.segmentId)).toHaveText('Samþykkt');

    // The side panels refresh once the actions stop (PANEL_REFRESH_MS, 1.5 s): wait past it. The /terms count is
    // the control that the refresh ran (the opening fetched it once), so "still one unit GET" covers it too.
    await page.waitForTimeout(2500);
    expect(termsGets.length, 'the panel refresh ran').toBeGreaterThanOrEqual(2);
    expect(gets, 'no save, accept or approve fetched the unit again').toHaveLength(1);

    // The counters follow the rows.
    // Each chip's own number, exactly (§C262: a substring check let "1 samþykkt" match "11 samþykkt").
    // §C307 B1: a chip counts the rows its filter shows, by each row's latest edit, not the edits in the unit.
    const approvedRows = data.segments.filter(
      (s) => (data.edits[s.segmentId] || [])[0]?.status === 'approved'
    ).length;
    const acceptedRows = data.segments.filter((s) => data.acceptances[s.segmentId]).length;
    await expect(statChip(page, 'samþykkt').locator('strong')).toHaveText(String(approvedRows + 1));
    await expect(statChip(page, 'staðfest').locator('strong')).toHaveText(String(acceptedRows + 1));
    await expect(page.locator('#module-progress-text')).toHaveText(
      `${data.segments.length - handledBefore - 2} af ${data.segments.length} eftir`
    );
    expect(errors).toEqual([]);
  });

  test('B sends one row back and approves the rest in one action', async ({ page, browser }) => {
    await signInAdmin(page, ADMIN_A);
    const data = await getUnit(page.request);
    const rows = virginRows(data).slice(0, 3);
    expect(rows).toHaveLength(3);
    const editIds = [];
    for (const seg of rows) {
      editIds.push((await apiSave(page.request, seg, `${seg.is}${SUFFIX}`)).editId);
    }
    const [sentBack, ...rest] = rows;

    const contextB = await browser.newContext();
    try {
      const pageB = await contextB.newPage();
      await signInAdmin(pageB, ADMIN_B);
      const errors = collectPageErrors(pageB);
      const gets = countUnitGets(pageB);
      await openUnit(pageB, { reviews: true, waitRow: sentBack.segmentId });
      await expect(pageB.locator('#filter-status')).toHaveValue('pending');

      // A's edits show ✓ to B, and the bar counts all three.
      for (const seg of rows) {
        await expect(rowOf(pageB, seg.segmentId).locator('.btn-approve')).toHaveCount(1);
      }
      const bar = pageB.locator('#review-bar');
      const button = pageB.locator('#review-bar-approve');
      await expect(bar).toBeVisible();
      await expect(button).toHaveText('Samþykkja allar 3');

      // 💬 sends one back: it asks for a topic, then the row updates in place and the bar's count falls.
      pageB.once('dialog', (d) => d.accept(`Umræðuefni e2e ${RUN_ID}`));
      const discussed = nextPost(pageB, `${API}/edit/${editIds[0]}/discuss`);
      await rowOf(pageB, sentBack.segmentId).locator('.btn-discuss').click();
      expect((await discussed).status()).toBe(200);
      await expect(statusOf(pageB, sentBack.segmentId)).toHaveText('Umræða');
      await expect(button).toHaveText('Samþykkja allar 2');

      // "Samþykkja allar 2": one confirmation, one request, both rows approved without a reload.
      const asked = [];
      pageB.once('dialog', (d) => {
        asked.push(d.message());
        d.accept();
      });
      const unitApproval = nextPost(pageB, `${MODULE_URL}/approve-edits`);
      await button.click();
      const res = await unitApproval;
      expect(res.status(), await res.text()).toBe(200);
      expect(asked).toEqual(['Samþykkja 2 breytingar sem sjást í töflunni?']);
      const sent = res.request().postDataJSON();
      expect(sent.items.map((i) => i.editId).sort((a, b) => a - b)).toEqual(
        editIds.slice(1).sort((a, b) => a - b)
      );
      const body = await res.json();
      expect(body.approved.slice().sort((a, b) => a - b)).toEqual(
        editIds.slice(1).sort((a, b) => a - b)
      );
      expect(body.leftOut).toEqual([]);

      // Both approved rows stay on screen under the pending filter (plan ruling 5); the sent-back row stays in
      // discussion; nothing is left to approve, so the bar goes.
      for (const seg of rest) {
        await expect(rowOf(pageB, seg.segmentId)).toBeVisible();
        await expect(statusOf(pageB, seg.segmentId)).toHaveText('Samþykkt');
      }
      await expect(statusOf(pageB, sentBack.segmentId)).toHaveText('Umræða');
      await expect(bar).toBeHidden();
      await expect(toast(pageB, '2 breytingar samþykktar.')).toHaveCount(1);
      await expect(toast(pageB, '2 breytingar samþykktar.')).toHaveAttribute('data-shown', '1'); // the same text again adds no box (IR-18)
      expect(gets, 'the discussion and the unit approval fetched the unit again').toHaveLength(1);
      expect(errors).toEqual([]);
    } finally {
      await contextB.close();
    }
  });

  test("an edit A re-saves after B's list opened is left out and shows A's new text", async ({
    page,
    browser,
  }) => {
    await signInAdmin(page, ADMIN_A);
    const data = await getUnit(page.request);
    const [changed, steady] = virginRows(data);
    expect(changed && steady).toBeTruthy();
    const changedId = (await apiSave(page.request, changed, `${changed.is}${SUFFIX}`)).editId;
    const steadyId = (await apiSave(page.request, steady, `${steady.is}${SUFFIX}`)).editId;

    const contextB = await browser.newContext();
    try {
      const pageB = await contextB.newPage();
      await signInAdmin(pageB, ADMIN_B);
      const errors = collectPageErrors(pageB);
      const gets = countUnitGets(pageB);
      await openUnit(pageB, { reviews: true, waitRow: changed.segmentId });
      const button = pageB.locator('#review-bar-approve');
      await expect(button).toHaveText('Samþykkja allar 2');
      const drawnHash = await rowOf(pageB, changed.segmentId).getAttribute(
        'data-displayed-edit-sha256'
      );
      expect(drawnHash).toMatch(/^[0-9a-f]{64}$/);

      // A re-saves the first edit over the row A's page displays (its id and the hash the server computed).
      const shown = (await getUnit(page.request)).edits[changed.segmentId][0];
      expect(shown.id).toBe(changedId);
      expect(shown.contentSha256).toBe(drawnHash);
      const revised = `${changed.is}${SUFFIX} endurskoðað`;
      const resaved = await apiSave(page.request, changed, revised, {
        displayedEditId: shown.id,
        displayedEditSha256: shown.contentSha256,
      });
      expect(resaved.editId).toBe(changedId);
      expect(resaved.updated).toBe(true);
      const nowShown = (await getUnit(page.request)).edits[changed.segmentId][0];
      expect(nowShown.contentSha256).not.toBe(drawnHash);

      // B approves what the list shows: the re-saved edit is left out, the other approved.
      pageB.once('dialog', (d) => d.accept());
      const unitApproval = nextPost(pageB, `${MODULE_URL}/approve-edits`);
      await button.click();
      const res = await unitApproval;
      expect(res.status(), await res.text()).toBe(200);
      const sentItems = res.request().postDataJSON().items;
      expect(sentItems.find((i) => i.editId === changedId)).toEqual({
        editId: changedId,
        reviewedEditSha256: drawnHash,
      });
      const body = await res.json();
      expect(body.approved).toEqual([steadyId]);
      expect(body.leftOut).toEqual([{ editId: changedId, code: 'REVIEW_TEXT_CHANGED' }]);

      await expect(statusOf(pageB, steady.segmentId)).toHaveText('Samþykkt');
      const changedRow = rowOf(pageB, changed.segmentId);
      await expect(statusOf(pageB, changed.segmentId)).toHaveText('Bíður');
      await expect(changedRow).toContainText('endurskoðað');
      await expect(changedRow).toHaveAttribute(
        'data-displayed-edit-sha256',
        nowShown.contentSha256
      );
      await expect(
        toast(pageB, 'Ekki samþykkt: textanum var breytt eftir að hann birtist þér (1).')
      ).toHaveCount(1);
      await expect(
        toast(pageB, 'Ekki samþykkt: textanum var breytt eftir að hann birtist þér (1).')
      ).toHaveAttribute('data-shown', '1');

      // The row as redrawn carries the new hash, so B's ✓ on it now approves A's new text.
      const single = nextPost(pageB, `${API}/edit/${changedId}/approve`);
      await changedRow.locator('.btn-approve').click();
      const singleRes = await single;
      expect(singleRes.status(), await singleRes.text()).toBe(200);
      expect(singleRes.request().postDataJSON().reviewedEditSha256).toBe(nowShown.contentSha256);
      await expect(statusOf(pageB, changed.segmentId)).toHaveText('Samþykkt');
      expect(gets, 'nothing here fetched the unit again').toHaveLength(1);
      expect(errors).toEqual([]);
    } finally {
      await contextB.close();
    }
  });

  test('a second save on the same row, without a reload, succeeds', async ({ page }) => {
    await signInAdmin(page, ADMIN_A);
    const data = await getUnit(page.request);
    const [target] = virginRows(data);
    expect(target).toBeTruthy();

    const errors = collectPageErrors(page);
    const gets = countUnitGets(page);
    await openUnit(page, { waitRow: target.segmentId });
    const row = rowOf(page, target.segmentId);

    const first = await saveInPane(page, target.segmentId, `${target.is}${SUFFIX}`);
    expect(first.status(), await first.text()).toBe(200);
    const firstEdit = (await first.json()).unit.edits[target.segmentId][0];
    await expect(statusOf(page, target.segmentId)).toHaveText('Bíður');
    // The row now names the edit it displays, with the hash the server computed for it.
    await expect(row).toHaveAttribute('data-displayed-edit-id', String(firstEdit.id));
    await expect(row).toHaveAttribute('data-displayed-edit-sha256', firstEdit.contentSha256);

    const second = await saveInPane(page, target.segmentId, `${target.is}${SUFFIX} aftur`);
    expect(second.status(), await second.text()).toBe(200);
    const sent = second.request().postDataJSON();
    expect(sent.displayedEditId).toBe(firstEdit.id);
    expect(sent.displayedEditSha256).toBe(firstEdit.contentSha256);
    const secondBody = await second.json();
    expect(secondBody.editId).toBe(firstEdit.id);
    expect(secondBody.updated).toBe(true);
    await expect(row).toContainText('aftur');
    expect(gets, 'neither save fetched the unit again').toHaveLength(1);
    expect(errors).toEqual([]);
  });

  test('Ctrl+Enter in a box saves and focuses the next unhandled row; outside a box it moves B to the next approvable edit', async ({
    page,
    browser,
  }) => {
    await signInAdmin(page, ADMIN_A);
    const data = await getUnit(page.request);
    const [typed] = virginRows(data);
    expect(typed).toBeTruthy();
    // "Unhandled" is the progress bar's rule: no edit of any status and no acceptance.
    const unhandled = (s) =>
      !(data.edits[s.segmentId] || []).length && !data.acceptances[s.segmentId];
    const at = data.segments.findIndex((s) => s.segmentId === typed.segmentId);
    const next = data.segments.slice(at + 1).find(unhandled);
    expect(next, 'an unhandled row follows the typed one').toBeTruthy();

    // In a box (A): Ctrl+Enter saves, then opens the next unhandled row and focuses its box.
    const errors = collectPageErrors(page);
    await openUnit(page, { waitRow: typed.segmentId });
    const row = rowOf(page, typed.segmentId);
    await pressInRow(row.locator('.btn-edit'));
    const box = row.locator('textarea');
    await box.fill(`${typed.is}${SUFFIX}`);
    const saved = nextPost(page, `${MODULE_URL}/edit`);
    await box.press('Control+Enter');
    const savedRes = await saved;
    expect(savedRes.status(), await savedRes.text()).toBe(200);
    const typedEditId = (await savedRes.json()).editId;
    await expect(statusOf(page, typed.segmentId)).toHaveText('Bíður');
    await expect(rowOf(page, next.segmentId).locator('.edit-panel.active')).toHaveCount(1);
    await expect(rowOf(page, next.segmentId).locator('textarea')).toBeFocused();
    expect(errors).toEqual([]);

    // A second pending edit of A's, later in the unit.
    const after = await getUnit(page.request);
    const nextAt = after.segments.findIndex((s) => s.segmentId === next.segmentId);
    const later = virginRows(after).find(
      (s) => after.segments.findIndex((x) => x.segmentId === s.segmentId) > nextAt
    );
    expect(later, 'a virgin row after the opened one').toBeTruthy();
    const laterEditId = (await apiSave(page.request, later, `${later.is}${SUFFIX}`)).editId;

    // Outside a box (B): Ctrl+Enter moves the cursor to the next approvable edit and approves nothing.
    const contextB = await browser.newContext();
    try {
      const pageB = await contextB.newPage();
      await signInAdmin(pageB, ADMIN_B);
      const errorsB = collectPageErrors(pageB);
      const reviewPosts = [];
      pageB.on('request', (r) => {
        if (r.method() === 'POST' && /\/approve(-edits)?$/.test(pathOf(r.url()))) {
          reviewPosts.push(r.url());
        }
      });
      // What B may approve in this unit, in module order, by the server's flag. A's two pending edits are among
      // them; an earlier test's pending edit may be too (the second-save test leaves its edit waiting).
      const seenByB = await getUnit(pageB.request);
      const stops = seenByB.segments
        .map((s) => s.segmentId)
        .filter((id) => (seenByB.edits[id] || [])[0]?.approvable === true);
      expect(stops).toEqual(expect.arrayContaining([typed.segmentId, later.segmentId]));

      await openUnit(pageB, { waitRow: typed.segmentId });
      for (const id of stops) {
        await expect(rowOf(pageB, id).locator('.btn-approve')).toHaveCount(1);
      }

      // From no cursor, each press moves the cursor to the next approvable row, in module order.
      await pageB.evaluate(() => /** @type {HTMLElement} */ (document.activeElement)?.blur());
      for (const [i, id] of stops.entries()) {
        await pageB.keyboard.press('Control+Enter');
        await expect(rowOf(pageB, id)).toHaveClass(/kbd-cursor/);
        if (i > 0) await expect(rowOf(pageB, stops[i - 1])).not.toHaveClass(/kbd-cursor/);
      }
      // Past the last one there is none: the cursor stays where it is.
      await pageB.keyboard.press('Control+Enter');
      await expect(rowOf(pageB, stops[stops.length - 1])).toHaveClass(/kbd-cursor/);
      await expect(pageB.locator('#segments-body tr.kbd-cursor')).toHaveCount(1);

      // Nothing was approved: no review request, and every edit the cursor visited still waits.
      expect(reviewPosts).toEqual([]);
      for (const id of stops) await expect(statusOf(pageB, id)).toHaveText('Bíður');
      const final = await getUnit(page.request);
      expect(final.edits[typed.segmentId][0]).toMatchObject({ id: typedEditId, status: 'pending' });
      expect(final.edits[later.segmentId][0]).toMatchObject({ id: laterEditId, status: 'pending' });
      expect(errorsB).toEqual([]);
    } finally {
      await contextB.close();
    }
  });

  // §C262 (ruled 2026-11-28): Ctrl+Enter on an unchanged pane accepts nothing. It says what Ctrl+Shift+Enter would
  // do, and only where that key would accept the row: an acceptance is a recorded act, so it stays deliberate.
  test('Ctrl+Enter on an unchanged pane saves nothing, says so, and readies that row for Ctrl+Shift+Enter', async ({
    page,
  }) => {
    await signInAdmin(page, ADMIN_A);
    const data = await getUnit(page.request);
    const [plain, attested] = virginRows(data);
    expect(plain && attested).toBeTruthy();

    const errors = collectPageErrors(page);
    const editPosts = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && pathOf(r.url()) === `${MODULE_URL}/edit`)
        editPosts.push(r.url());
    });
    await openUnit(page, { waitRow: plain.segmentId });

    // Control row: once accepted, Ctrl+Shift+Enter would not accept it again, so its unchanged pane gets no hint.
    const acceptedRes = nextPost(page, `${MODULE_URL}/accept`);
    await pressInRow(rowOf(page, attested.segmentId).locator('.btn-accept'));
    expect((await acceptedRes).status()).toBe(200);
    const attestedRow = rowOf(page, attested.segmentId);
    await expect(attestedRow.locator('.edit-status.accepted')).toHaveCount(1);
    await pressInRow(attestedRow.locator('.btn-edit'));
    await attestedRow.locator('textarea').focus();
    await attestedRow.locator('textarea').press('Control+Enter');
    await expect(attestedRow.locator('.edit-panel.active')).toHaveCount(0);

    // The row Ctrl+Shift+Enter would accept: the hint, the cursor on it, no save and no next pane.
    const row = rowOf(page, plain.segmentId);
    await pressInRow(row.locator('.btn-edit'));
    await row.locator('textarea').focus();
    await row.locator('textarea').press('Control+Enter');
    await expect(toast(page, HINT_MT)).toHaveCount(1);
    await expect(toast(page, HINT_MT)).toHaveAttribute('data-shown', '1'); // once: the control row above showed none (IR-18: the same text again adds no box)
    await expect(row.locator('.edit-panel.active')).toHaveCount(0);
    await expect(page.locator('#segments-body .edit-panel.active')).toHaveCount(0);
    await expect(row).toHaveClass(/kbd-cursor/);
    expect(editPosts, 'an unchanged pane sends no save').toEqual([]);

    // One Ctrl+Shift+Enter accepts that row, and no other.
    const accepted = nextPost(page, `${MODULE_URL}/accept`);
    await page.keyboard.press('Control+Shift+Enter');
    const acc = await accepted;
    expect(acc.status(), await acc.text()).toBe(200);
    expect(acc.request().postDataJSON().segmentId).toBe(plain.segmentId);
    await expect(row.locator('.edit-status.accepted')).toHaveCount(1);
    expect(errors).toEqual([]);
  });

  // §C262: the version history is not a <dialog>, so focusOwnsKey cannot see it; with the focus on the page under
  // it (a click on its list moves the focus there), Ctrl+Enter must not move the cursor in the table behind it.
  test('Ctrl+Enter leaves the rows alone while the version history is open', async ({ page }) => {
    await signInAdmin(page, ADMIN_A);
    const data = await getUnit(page.request);
    const [target] = virginRows(data);
    expect(target).toBeTruthy();
    await apiSave(page.request, target, `${target.is}${SUFFIX}`);

    await signInAdmin(page, ADMIN_B);
    const errors = collectPageErrors(page);
    await openUnit(page, { waitRow: target.segmentId });
    await expect(rowOf(page, target.segmentId).locator('.btn-approve')).toHaveCount(1);
    const cursorRows = page.locator('#segments-body tr.kbd-cursor');
    await expect(cursorRows).toHaveCount(0);

    await openMenu(page, 'manage');
    await page.locator('#btn-history').click();
    await expect(page.locator('#vh-overlay')).toHaveClass(/active/);
    await page.locator('#vh-list').click(); // not focusable: the focus moves to the page
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
    await page.keyboard.press('Control+Enter');
    // Control for the wait: the overlay's own Escape-free state is unchanged, and the cursor did not move.
    await expect(page.locator('#vh-overlay')).toHaveClass(/active/);
    await expect(cursorRows).toHaveCount(0);

    // Control: with the history closed, the same key from the same focus moves the cursor.
    await page.locator('#vh-close').click();
    await expect(page.locator('#vh-overlay')).not.toHaveClass(/active/);
    await page.evaluate(() => /** @type {HTMLElement} */ (document.activeElement)?.blur());
    await page.keyboard.press('Control+Enter');
    await expect(cursorRows).toHaveCount(1);
    expect(errors).toEqual([]);
  });

  // §C262 (ruled 2026-11-28): Ctrl+Shift+Enter accepts the row under the cursor, and while the version history
  // covers the table that row is out of sight, so the key does nothing there either. Measured before the fix: two
  // presses with the history open sent one /accept.
  test('Ctrl+Shift+Enter accepts nothing while the version history is open', async ({ page }) => {
    await signInAdmin(page, ADMIN_A);
    const data = await getUnit(page.request);
    const [first] = virginRows(data);
    expect(first).toBeTruthy();
    const errors = collectPageErrors(page);
    const accepts = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && pathOf(r.url()) === `${MODULE_URL}/accept`) {
        accepts.push(r.postDataJSON().segmentId);
      }
    });
    await openUnit(page, { waitRow: first.segmentId });

    await openMenu(page, 'manage');
    await page.locator('#btn-history').click();
    await expect(page.locator('#vh-overlay')).toHaveClass(/active/);
    await page.locator('#vh-list').click(); // not focusable: the focus moves to the page
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
    await page.keyboard.press('Control+Shift+Enter'); // would place the cursor
    await page.keyboard.press('Control+Shift+Enter'); // would accept the row under it
    await expect(page.locator('#vh-overlay')).toHaveClass(/active/);

    // Control, and the wait for the assertion: with the history closed, the same two presses accept one row. Had
    // the presses above accepted one, its request would have gone first and there would be two.
    await page.locator('#vh-close').click();
    await expect(page.locator('#vh-overlay')).not.toHaveClass(/active/);
    await page.evaluate(() => /** @type {HTMLElement} */ (document.activeElement)?.blur());
    await page.keyboard.press('Control+Shift+Enter');
    const accepted = nextPost(page, `${MODULE_URL}/accept`);
    await page.keyboard.press('Control+Shift+Enter');
    const res = await accepted;
    expect(res.status(), await res.text()).toBe(200);
    expect(accepts, 'only the press with the history closed accepted a row').toHaveLength(1);
    await expect(rowOf(page, accepts[0]).locator('.edit-status.accepted')).toHaveCount(1);
    expect(errors).toEqual([]);
  });

  // §C262: a refused ✓ whose answer carries no rows (the unit view failed to build, ruling P10) reloads the unit,
  // as a unit approval does (P13), instead of leaving the row as it was drawn.
  test('a refused ✓ whose answer carries no rows reloads the unit and shows the new text', async ({
    page,
    browser,
  }) => {
    await signInAdmin(page, ADMIN_A);
    const data = await getUnit(page.request);
    const [target] = virginRows(data);
    expect(target).toBeTruthy();
    const editId = (await apiSave(page.request, target, `${target.is}${SUFFIX}`)).editId;

    const contextB = await browser.newContext();
    try {
      const pageB = await contextB.newPage();
      await signInAdmin(pageB, ADMIN_B);
      const errors = collectPageErrors(pageB);
      await openUnit(pageB, { waitRow: target.segmentId });
      const rowB = rowOf(pageB, target.segmentId);
      await expect(rowB.locator('.btn-approve')).toHaveCount(1);

      // A re-saves the row after B's page drew it, so B's ✓ is refused (REVIEW_TEXT_CHANGED).
      const shown = (await getUnit(page.request)).edits[target.segmentId][0];
      const revised = `${target.is}${SUFFIX} endurskoðað`;
      await apiSave(page.request, target, revised, {
        displayedEditId: shown.id,
        displayedEditSha256: shown.contentSha256,
      });

      // The refusal as the server sends it, less its rows.
      await pageB.route(`**${API}/edit/${editId}/approve`, async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        delete body.unit;
        await route.fulfill({ response, json: body });
      });
      const gets = countUnitGets(pageB);
      pageB.once('dialog', (d) => d.accept());
      const refused = nextPost(pageB, `${API}/edit/${editId}/approve`);
      await rowB.locator('.btn-approve').click();
      const res = await refused;
      expect(res.status()).toBe(409);
      expect((await res.json()).unit, 'control: the answer the page read carried no rows').toBe(
        undefined
      );

      await expect.poll(() => gets.length, { message: 'the unit was reloaded' }).toBe(1);
      await expect(rowB).toContainText('endurskoðað');
      await expect(statusOf(pageB, target.segmentId)).toHaveText('Bíður');
      expect(errors).toEqual([]);
    } finally {
      await contextB.close();
    }
  });

  // §C262: a unit approval that answers after the reviewer left the unit says what happened, naming the unit, and
  // touches nothing else: no rows applied and no reload of the unit left (R1). Runs last here: it approves every
  // waiting edit the bar shows in this unit.
  test('a unit approval that finishes after B left the unit says so in a toast and re-serves nothing', async ({
    page,
    browser,
  }) => {
    await signInAdmin(page, ADMIN_A);
    const data = await getUnit(page.request);
    const rows = virginRows(data).slice(0, 2);
    expect(rows).toHaveLength(2);
    for (const seg of rows) await apiSave(page.request, seg, `${seg.is}${SUFFIX}`);

    const contextB = await browser.newContext();
    try {
      const pageB = await contextB.newPage();
      await signInAdmin(pageB, ADMIN_B);
      const errors = collectPageErrors(pageB);
      await openUnit(pageB, { waitRow: rows[0].segmentId });
      const button = pageB.locator('#review-bar-approve');
      await expect(button).toBeEnabled();

      // Hold the answer until B has left the unit.
      let release = () => {};
      const held = new Promise((resolve) => (release = resolve));
      await pageB.route(`**${MODULE_URL}/approve-edits`, async (route) => {
        await held;
        await route.continue();
      });
      pageB.once('dialog', (d) => d.accept());
      const sent = pageB.waitForRequest(
        (r) => r.method() === 'POST' && pathOf(r.url()) === `${MODULE_URL}/approve-edits`
      );
      const answered = pageB.waitForResponse(
        (r) => r.request().method() === 'POST' && pathOf(r.url()) === `${MODULE_URL}/approve-edits`
      );
      await button.click();
      await sent;

      await pageB.locator('#btn-back').click();
      await expect(pageB.locator('#module-selector')).toBeVisible();
      const getsAfterLeaving = countUnitGets(pageB);

      release();
      const res = await answered;
      expect(res.status(), await res.text()).toBe(200);
      const body = await res.json();
      expect(body.approved.length).toBeGreaterThanOrEqual(2);
      const note = toast(pageB, `${MODULE}: `);
      await expect(note).toHaveCount(1);
      await expect(note).toContainText(`${body.approved.length} breytingar samþykktar`);
      expect(getsAfterLeaving, 'the unit left is not served again').toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await contextB.close();
    }
  });
});

/**
 * P17: the self-approval rule on screen, in a book that refuses it (efnafraedi-2e, unit m68704; see the header).
 * The refusal itself is pinned by the server tests; this checks what each head editor is shown.
 *
 * ⚠️ THIS UNIT IS NOT QUIET, AND THE TEST SAYS SO RATHER THAN HOPING. segment-editor.spec.js's propagation test
 * saves "By the end of this section…" into every chemistry unit that carries it, m68704 included, as a pending
 * edit by another user, at a moment this spec does not control (measured: the first whole-suite run found it
 * here). The review bar counts every waiting edit shown in a unit, so the test isolates its own row by its
 * category: it saves with `omission`, which no other spec uses, and both pages filter on it. It picks a plain
 * paragraph, whose text no propagation reaches, and approves only its own edit.
 */
test.describe('s25 in a book that refuses self-approval (efnafraedi-2e m68704)', () => {
  const CHEM = { book: 'efnafraedi-2e', chapter: '3', moduleId: 'm68704' };
  const CHEM_URL = unitUrl(CHEM);
  const CATEGORY = 'omission';
  const HEAD_A = { id: 68000 + (RUN_ID % 1000), username: `e2e-unit-review-head-a-${RUN_ID}` };
  const HEAD_B = { id: 69000 + (RUN_ID % 1000), username: `e2e-unit-review-head-b-${RUN_ID}` };

  /** Open the unit as "Yfirlestrar" does, then show only rows with an edit of this test's category. */
  async function openOwnRows(page, segmentId) {
    await openUnit(page, { unit: CHEM, reviews: true, waitRow: segmentId });
    await setFilter(page, 'category', CATEGORY);
    await expect(page.locator('#segments-body tr[data-segment-id]')).toHaveCount(1);
    await expect(rowOf(page, segmentId)).toBeVisible();
  }

  test("A's own pending edit shows A no ✓ but the note; head editor B sees ✓ and the bar, and approves it", async ({
    page,
    browser,
  }) => {
    await loginAs(page, 'head-editor', HEAD_A.id, { username: HEAD_A.username });
    const data = await getUnit(page.request, CHEM_URL);
    const [target] = virginRows(data).filter((s) => s.segmentType === 'para');
    expect(target).toBeTruthy();
    const saved = await apiSave(
      page.request,
      target,
      `${target.is}${SUFFIX}`,
      { category: CATEGORY },
      CHEM_URL
    );
    const editId = saved.editId;

    // Control: the missing ✓ is the server's rule, not only the page's. A's own approval is refused.
    const shown = (await getUnit(page.request, CHEM_URL)).edits[target.segmentId][0];
    expect(shown.id).toBe(editId);
    expect(shown.approvable).toBe(false);
    const own = await page.request.post(`${API}/edit/${editId}/approve`, {
      data: { reviewedEditSha256: shown.contentSha256 },
    });
    expect(own.status()).toBe(403);
    expect((await own.json()).code).toBe('SELF_APPROVAL');

    const errorsA = collectPageErrors(page);
    await openOwnRows(page, target.segmentId);
    const rowA = rowOf(page, target.segmentId);
    await expect(statusOf(page, target.segmentId)).toHaveText('Bíður');
    await expect(rowA.locator('.btn-approve')).toHaveCount(0);
    await expect(rowA.locator('.review-note')).toHaveText(
      'Annar aðalritstjóri samþykkir þessa breytingu.'
    );
    // Reject and discuss of one's own edit stay (spec §6, scope).
    await expect(rowA.locator('.btn-reject')).toHaveCount(1);
    await expect(rowA.locator('.btn-discuss')).toHaveCount(1);
    // The bar never counts A's own edit. With only A's row shown it has nothing to send: it is hidden, or (when
    // another user's edit waits elsewhere in the unit, hidden by the filter) shown with its button disabled.
    if (await page.locator('#review-bar').isVisible()) {
      await expect(page.locator('#review-bar-approve')).toBeDisabled();
      await expect(page.locator('#review-bar-approve')).toHaveText('Samþykkja allar');
    }
    expect(errorsA).toEqual([]);

    const contextB = await browser.newContext();
    try {
      const pageB = await contextB.newPage();
      await loginAs(pageB, 'head-editor', HEAD_B.id, { username: HEAD_B.username });
      const errorsB = collectPageErrors(pageB);
      await openOwnRows(pageB, target.segmentId);
      const rowB = rowOf(pageB, target.segmentId);
      await expect(rowB.locator('.btn-approve')).toHaveCount(1);
      await expect(rowB.locator('.review-note')).toHaveCount(0);
      await expect(pageB.locator('#review-bar')).toBeVisible();
      const button = pageB.locator('#review-bar-approve');
      await expect(button).toBeEnabled();
      await expect(button).toHaveText('Samþykkja breytinguna');

      pageB.once('dialog', (d) => d.accept());
      const unitApproval = nextPost(pageB, `${CHEM_URL}/approve-edits`);
      await button.click();
      const res = await unitApproval;
      expect(res.status(), await res.text()).toBe(200);
      expect(
        res
          .request()
          .postDataJSON()
          .items.map((i) => i.editId)
      ).toEqual([editId]);
      const body = await res.json();
      expect(body.approved).toEqual([editId]);
      expect(body.leftOut).toEqual([]);
      await expect(statusOf(pageB, target.segmentId)).toHaveText('Samþykkt');
      expect(errorsB).toEqual([]);
    } finally {
      await contextB.close();
    }
  });
});
