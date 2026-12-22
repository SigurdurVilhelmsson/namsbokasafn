// @ts-check
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');
const { errorNotices, recordErrorNotices } = require('./helpers/error-notices');
const { pickPastReservedBlock } = require('./helpers/segments');

/**
 * §C218: each person's unsaved text in the browser is kept for them alone. Two people share one computer (one
 * browser context), switching with loginAs:
 *
 * - a segment draft A typed is not offered to B on the same unit, and is offered to A again (the control);
 * - a save of A's that failed and was queued is not sent while B is signed in, and is sent, as A's, once A is back
 *   (the control);
 * - a figure draft A typed is restored for A, never for B;
 * - a page that learned A when it loaded asks again who is signed in when it opens a unit: B now, and it reloads
 *   before it opens, restores or writes anything; nobody, and it goes to sign-in; unknown, and it opens nothing
 *   (ruling R12c): the module list again with one alert, every draft as it was, and on a reload of an open unit the
 *   pane keeps its unsaved text and the draft timers keep storing it.
 *
 * Writes one real edit, in the queue test's control, as its own person A, on its own row (helpers/segments.js's
 * 'drafts-per-person' claim, past MTA-R3's reserved block), and deletes it at the end of that test (asserted), so a
 * run against a server left running starts clean. The other tests write nothing to the server: their text stays
 * unsaved in the browser.
 *
 * The person ids (30000-31999) and usernames are this spec's own: the segment editor tells people apart by username,
 * so the two differ in both. The id ranges were checked against every other spec's on 2026-12-11.
 */
const UI = new Function(
  `${fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'ui-strings.js'), 'utf8')}; return UI;`
)();

const BOOK = '__e2e-fixture__';
const CHAPTER = '1';
const MODULE = 'm68664';
const MODULE_URL = `/api/segment-editor/${BOOK}/${CHAPTER}/${MODULE}`;
/** Another unit of the chapter, only ever opened, never written to. */
const OTHER_MODULE = 'm68663';
const OTHER_MODULE_URL = `/api/segment-editor/${BOOK}/${CHAPTER}/${OTHER_MODULE}`;

/**
 * The one error of an open that could not ask who is signed in (R12c): loadModule's own failure message, with an
 * existing string as its cause, shown as a notice in the page (§C307 A2; it was an alert). A missing key would make
 * both sides "…: undefined", so its presence is asserted.
 */
function unknownError() {
  expect(typeof UI.pipeline.connectionLost).toBe('string');
  expect(UI.pipeline.connectionLost.length).toBeGreaterThan(0);
  return `${UI.common.errorLoading}${UI.pipeline.connectionLost}`;
}

const RUN_ID = Date.now();
const PERSON_A = { id: 30000 + (RUN_ID % 1000), username: `e2e-drafts-a-${RUN_ID}` };
const PERSON_B = { id: 31000 + (RUN_ID % 1000), username: `e2e-drafts-b-${RUN_ID}` };

/** @param {import('@playwright/test').Page} page @param {{id: number, username: string}} person */
const signIn = (page, person) =>
  loginAs(page, 'admin', person.id, { username: person.username, name: person.username });

/** @param {import('@playwright/test').Page} page @param {string} segmentId */
const rowOf = (page, segmentId) =>
  page.locator(`#segments-body tr[data-segment-id="${segmentId}"]`);

/** The unit's card on the module list. @param {import('@playwright/test').Page} page */
const moduleCard = (page) => page.locator(`.module-card[data-module-id="${MODULE}"]`);

/**
 * One block of one of the unit's figure cards, typed into and never saved. figure-review.spec.js saves other blocks
 * of this figure, never this one; its rows live for the whole run, so the tests below assert on their own sentinel
 * and never on the block's server value.
 */
const FIGURE = 'CNX_Chem_01_01_WaterDom';
const FIGURE_BLOCK = 'Quantity';
/** @param {import('@playwright/test').Page} page */
const figureBlock = (page) =>
  page.locator(
    `[data-figure-card="${FIGURE}"] [data-block-input][data-block-key="${FIGURE_BLOCK}"]`
  );
/** Open the figure fold: every unit opens with it closed, except where restored text opened it. */
const openFigures = async (page) => {
  const line = page.locator('#figure-review-section > summary');
  await expect(line).toBeVisible({ timeout: 10000 });
  if (!(await line.evaluate((el) => el.parentElement.open))) await line.click();
};
/** The figure text a test types: its sentinel, so it can be told from every other run's. */
const figureText = (sentinel) => `Fjöldi ${sentinel}`;

/** The unit's figure cards have answered (loadFigures restores a figure draft right after it builds the cards). */
const figuresLoaded = (page) =>
  page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/figures`));

/** Both background loads (loadTermData, loadRepetitions) of a unit, by default this spec's; each re-renders the table. */
const backgroundLoads = (page, moduleUrl = MODULE_URL) =>
  Promise.all([
    page.waitForResponse((r) => r.url().endsWith(`${moduleUrl}/terms`)),
    page.waitForResponse((r) => r.url().endsWith(`${moduleUrl}/repetitions`)),
  ]);

/**
 * Open the unit by deep link, so a reload reopens it. Returns once both background loads have answered: a restore
 * prompt, when there is one, comes before them (restoreDraft runs inside loadModule, before loadTermData).
 * @param {import('@playwright/test').Page} page
 * @param {'goto'|'reload'} how
 */
async function openUnit(page, how) {
  const background = backgroundLoads(page);
  if (how === 'goto') await page.goto(`/editor?book=${BOOK}&chapter=${CHAPTER}&module=${MODULE}`);
  else await page.reload();
  await expect(page.locator('#segments-body tr').first()).toBeVisible({ timeout: 10000 });
  await background;
}

/** This spec's row, with `suffix` appended to its text (screened for the save route's backstop). */
async function claimedRow(page, suffix) {
  const res = await page.request.get(MODULE_URL);
  expect(res.ok()).toBe(true);
  return pickPastReservedBlock((await res.json()).segments, 'drafts-per-person', { suffix });
}

/** The page's per-person key namespace for `ns`, once it knows who is signed in. */
const scopeOf = (page, ns) =>
  page.evaluate(async (n) => {
    await window.userStorage.ready();
    return window.userStorage.scope(n);
  }, ns);

/** Every seg-draft key, of anyone, whose value holds `text`. */
const draftKeysHolding = (page, text) =>
  page.evaluate(
    (t) =>
      Object.keys(localStorage).filter(
        (k) => k.startsWith('seg-draft:') && (localStorage.getItem(k) || '').includes(t)
      ),
    text
  );

/** Every fig-draft key, of anyone, whose value holds `text`. */
const figDraftKeysHolding = (page, text) =>
  page.evaluate(
    (t) =>
      Object.keys(localStorage).filter(
        (k) => k.startsWith('fig-draft:') && (localStorage.getItem(k) || '').includes(t)
      ),
    text
  );

/** The value stored under `key`, byte for byte, or null. */
const stored = (page, key) => page.evaluate((k) => localStorage.getItem(k), key);

/** The draft value stored under `key`, parsed (a segment draft's `drafts`, a figure draft's `figures`; both carry the
 * `ts` of their last write), or null. */
const storedDraft = (page, key) =>
  page.evaluate((k) => {
    try {
      return JSON.parse(localStorage.getItem(k) || 'null');
    } catch {
      return null;
    }
  }, key);

/**
 * From now on the page's question "who is signed in" cannot be answered: /api/auth/me answers 500. Returns a counter
 * of the answers served, so a test can show the page asked.
 * @param {import('@playwright/test').Page} page
 */
async function failAuthMe(page) {
  const served = { count: 0 };
  await page.route('**/api/auth/me', (route) => {
    served.count++;
    return route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'stub' }),
    });
  });
  return served;
}

/**
 * Waits until an open started at `from` (see `mark`) has ended, whichever way it ends: the unit's pane is on screen,
 * the page asked something, or it showed an error notice (a failed open shows its error as its last act; §C307 A2 moved
 * that error from an alert into the page). Each is the end of loadModule.
 * @param {import('@playwright/test').Page} page @param {string[]} asked @param {{asked: number, notices: number}} from
 */
async function openEnded(page, asked, from) {
  await expect
    .poll(
      async () =>
        asked.slice(from.asked).some((m) => !m.startsWith('beforeunload:')) ||
        (await errorNotices(page)).length > from.notices ||
        (await page.locator('#editor-container').isVisible()),
      { timeout: 15000 }
    )
    .toBe(true);
}

/**
 * Where the page's questions and its error notices stand, so a test can read what one action added to each.
 * @param {import('@playwright/test').Page} page @param {string[]} asked
 */
async function mark(page, asked) {
  return { asked: asked.length, notices: (await errorNotices(page)).length };
}

/** Every GET to exactly `pathname` (the unit's own endpoint, not its /figures, /terms or the chapter's list). */
function countGets(page, pathname) {
  /** @type {string[]} */
  const gets = [];
  page.on('request', (r) => {
    if (r.method() === 'GET' && new URL(r.url()).pathname === pathname) gets.push(r.url());
  });
  return gets;
}

/** Whether any textarea's value, or the page's text, holds `text`: a restored draft lives in a textarea's value. */
const onPage = (page, text) =>
  page.evaluate(
    (t) =>
      [...document.querySelectorAll('textarea')].some((ta) => ta.value.includes(t)) ||
      document.body.innerText.includes(t),
    text
  );

/** Whether any figure block's input holds `text`: a restored figure draft lives in an input's value. */
const inFigureInputs = (page, text) =>
  page.evaluate(
    (t) => [...document.querySelectorAll('[data-block-input]')].some((i) => i.value.includes(t)),
    text
  );

/**
 * The module list of the unit's chapter, with no unit open: a page load of its own, so a draft an earlier page load
 * stored is off screen. Returns once the page has learned who is signed in (saveRetry asks at load).
 * @param {import('@playwright/test').Page} page @param {{id: number}} person
 */
async function openList(page, person) {
  await page.goto(`/editor?book=${BOOK}&chapter=${CHAPTER}`);
  await expect(moduleCard(page)).toBeVisible({ timeout: 10000 });
  await expect
    .poll(() => page.evaluate(() => window.userStorage.userId()), { timeout: 10000 })
    .toBe(String(person.id));
}

/**
 * Open the unit by deep link, type into the claimed row and into the figure block, and leave both unsaved; the draft
 * timers store them. Returns the two draft keys.
 * @param {import('@playwright/test').Page} page
 */
async function leaveDrafts(page, picked, sentinel) {
  await openUnit(page, 'goto');
  const row = rowOf(page, picked.segmentId);
  await expect(async () => {
    await pressInRow(row.locator('button.btn-edit'), { timeout: 1000 });
    await row.locator('textarea').fill(picked.editedContent, { timeout: 1000 });
  }).toPass({ timeout: 10000 });
  await row.locator('textarea').dispatchEvent('input');
  await openFigures(page);
  await figureBlock(page).fill(figureText(sentinel), { timeout: 10000 });
  await expect.poll(() => draftKeysHolding(page, sentinel), { timeout: 15000 }).toHaveLength(1);
  await expect.poll(() => figDraftKeysHolding(page, sentinel), { timeout: 15000 }).toHaveLength(1);
  const [segKey] = await draftKeysHolding(page, sentinel);
  const [figKey] = await figDraftKeysHolding(page, sentinel);
  return { segKey, figKey };
}

/** The edits on `segmentId` whose text holds `text`, as the server lists them. */
async function editsHolding(page, segmentId, text) {
  const data = await (await page.request.get(MODULE_URL)).json();
  return (data.edits[segmentId] || []).filter((e) => (e.edited_content || '').includes(text));
}

/** The queue item stored under `key` whose body holds `text`, or null. */
const queuedHolding = (page, key, text) =>
  page.evaluate(
    ({ k, t }) => {
      let list;
      try {
        list = JSON.parse(localStorage.getItem(k) || '[]');
      } catch {
        return null;
      }
      if (!Array.isArray(list)) return null;
      return (
        list.find(
          (item) =>
            item &&
            item.options &&
            typeof item.options.body === 'string' &&
            item.options.body.includes(t)
        ) || null
      );
    },
    { k: key, t: text }
  );

/**
 * Settle every dialog: leaving a pane with unsaved text asks (beforeunload) and a failed save alerts, both accepted;
 * the restore question is accepted; a background re-render's closePanels is declined, so a restored pane stays.
 * Returns the list of `type:message` the page asked, in order.
 */
function answerDialogs(page) {
  const asked = [];
  page.on('dialog', (d) => {
    asked.push(`${d.type()}:${d.message()}`);
    (d.message() === UI.confirm.closePanels ? d.dismiss() : d.accept()).catch(() => {});
  });
  return asked;
}

test.describe('§C218: unsaved text stays with the person who typed it', () => {
  /** What a test leaves on the server, as {segmentId, sentinel}: removed after it, whatever its outcome. */
  let leftOnServer = null;
  test.afterEach(async ({ page }) => {
    if (!leftOnServer) return;
    const { segmentId, sentinel } = leftOnServer;
    leftOnServer = null;
    // Asserted: a run against a server left running would otherwise find this run's pending edit on the row, and
    // a row holding another editor's pending edit shows no edit button. Only its author may delete a pending edit,
    // so each person deletes their own: B's too (N1), which only a regression writes (A's text replayed as B's).
    for (const person of [PERSON_A, PERSON_B]) {
      await signIn(page, person);
      const own = (await editsHolding(page, segmentId, sentinel)).filter(
        (e) => e.editor_username === person.username
      );
      for (const e of own) {
        const res = await page.request.delete(`/api/segment-editor/edit/${e.id}`);
        expect(res.status(), `cleanup: DELETE edit ${e.id} as ${person.username}`).toBe(200);
      }
    }
    expect(await editsHolding(page, segmentId, sentinel)).toEqual([]);
  });

  test('a draft is offered only to the person who typed it', async ({ page }) => {
    test.setTimeout(90000);
    const asked = answerDialogs(page);
    const sentinel = `[drafts-per-person-${RUN_ID}-draft]`;

    // A types into the row and leaves the text unsaved; the draft timer stores it.
    await signIn(page, PERSON_A);
    const picked = await claimedRow(page, ` ${sentinel}`);
    await openUnit(page, 'goto');
    const row = rowOf(page, picked.segmentId);
    await expect(async () => {
      await pressInRow(row.locator('button.btn-edit'), { timeout: 1000 });
      await row.locator('textarea').fill(picked.editedContent, { timeout: 1000 });
    }).toPass({ timeout: 10000 });
    await row.locator('textarea').dispatchEvent('input');
    const scopeA = await scopeOf(page, 'seg-draft:');
    expect(scopeA).toBe(`seg-draft:u=${PERSON_A.id}:`); // the page knows A
    await expect.poll(() => draftKeysHolding(page, sentinel), { timeout: 15000 }).toHaveLength(1);
    const [keyA] = await draftKeysHolding(page, sentinel);
    // Soft, so that on code that writes the bare key the run still reaches B's arm below.
    expect.soft(keyA.startsWith(scopeA), keyA).toBe(true);

    // B, on the same computer, opens the same unit.
    await signIn(page, PERSON_B);
    const beforeB = asked.length;
    await openUnit(page, 'reload');
    expect(await scopeOf(page, 'seg-draft:')).toBe(`seg-draft:u=${PERSON_B.id}:`); // the page knows B
    const askedB = asked.slice(beforeB).filter((m) => !m.startsWith('beforeunload:'));
    expect(askedB).toEqual([]); // no restore prompt, and nothing else asked
    expect(await errorNotices(page)).toEqual([]); // nor an error notice (§C307 A2)
    expect(await onPage(page, sentinel)).toBe(false);
    // The draft is still there, under A's key: B's page neither offered it nor removed it.
    expect(await draftKeysHolding(page, sentinel)).toEqual([keyA]);

    // Control: A comes back, and is offered the draft.
    await signIn(page, PERSON_A);
    const beforeA = asked.length;
    await openUnit(page, 'reload');
    expect(asked.slice(beforeA)).toContain(`confirm:${UI.confirm.draftRecovery(1)}`);
    await expect(rowOf(page, picked.segmentId).locator('textarea')).toHaveValue(
      picked.editedContent
    );
  });

  test("A's failed save is not sent under B's sign-in", async ({ page }) => {
    test.setTimeout(120000);
    answerDialogs(page);
    const sentinel = `[drafts-per-person-${RUN_ID}-queue]`;

    await signIn(page, PERSON_A);
    const picked = await claimedRow(page, ` ${sentinel}`);
    leftOnServer = { segmentId: picked.segmentId, sentinel }; // the control lands a real edit
    await openUnit(page, 'goto');

    // The save route. The first POST (A's live save) answers 500, so saveRetry queues it for A. Every later one is
    // HELD, never answered, until B's page has loaded: A's own replay then neither succeeds nor fails, so its attempt
    // count cannot advance to MAX_ATTEMPTS (3), where the item would be parked and this test would pass vacuously.
    // Once released, a request goes to the real server, so a wrong replay would land and be seen.
    /** @type {{phase: string, body: string}[]} */
    const posts = [];
    /** @type {import('@playwright/test').Route[]} */
    const held = [];
    let phase = 'A';
    let released = false;
    await page.route(`**${MODULE_URL}/edit`, (route) => {
      const request = route.request();
      if (request.method() !== 'POST') return route.continue();
      posts.push({ phase, body: request.postData() || '' });
      if (posts.length === 1) {
        return route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'stub' }),
        });
      }
      if (!released) {
        held.push(route); // never answered: its page is gone by the time anything is released
        return undefined;
      }
      return route.continue();
    });

    const row = rowOf(page, picked.segmentId);
    await expect(async () => {
      await pressInRow(row.locator('button.btn-edit'), { timeout: 1000 });
      await row.locator('textarea').fill(picked.editedContent, { timeout: 1000 });
    }).toPass({ timeout: 10000 });
    await row.getByRole('button', { name: 'Vista', exact: true }).click();

    // A's own tab replays it (its owner check passed): the replay is the held request.
    await expect.poll(() => held.length, { timeout: 10000 }).toBe(1);
    expect(posts.map((p) => p.body.includes(sentinel))).toEqual([true, true]);
    // Just before the switch: A's queue holds the text, with attempts left, so A's return below can replay it.
    const queueKeyA = await scopeOf(page, 'saveRetryQueue:');
    expect(queueKeyA).toBe(`saveRetryQueue:u=${PERSON_A.id}:`);
    const itemA = await queuedHolding(page, queueKeyA, sentinel);
    expect(itemA).not.toBeNull();
    expect(itemA.attempts).toBeLessThan(3);

    // B signs in on the same computer and the page reloads, which ends A's page and its timers. Still held.
    phase = 'B';
    await signIn(page, PERSON_B);
    await openUnit(page, 'reload');
    const queueKeyB = await scopeOf(page, 'saveRetryQueue:');
    expect(queueKeyB).toBe(`saveRetryQueue:u=${PERSON_B.id}:`); // the page knows B
    released = true;
    // Past saveRetry's whole backoff (1 s + 2 s + 4 s).
    await page.waitForTimeout(8000);
    expect(posts.filter((p) => p.phase === 'B' && p.body.includes(sentinel))).toEqual([]);
    expect(await queuedHolding(page, queueKeyA, sentinel)).not.toBeNull(); // still A's, still queued
    expect(await queuedHolding(page, queueKeyB, sentinel)).toBeNull();

    // Control: A comes back, and the replay is sent, as A's, and lands.
    phase = 'A again';
    await signIn(page, PERSON_A);
    const replay = page.waitForResponse(
      (r) =>
        r.request().method() === 'POST' &&
        r.url().endsWith(`${MODULE_URL}/edit`) &&
        (r.request().postData() || '').includes(sentinel),
      { timeout: 30000 }
    );
    await openUnit(page, 'reload');
    const answer = await replay;
    expect(answer.status()).toBe(200);
    expect(JSON.parse(answer.request().postData() || '{}').replayed).toBe(true);
    const landed = await editsHolding(page, picked.segmentId, sentinel);
    expect(landed.map((e) => e.editor_username)).toEqual([PERSON_A.username]);
    // afterEach deletes it.
  });

  test('a figure draft is restored for the person who typed it, never for another', async ({
    page,
  }) => {
    test.setTimeout(90000);
    answerDialogs(page);
    const sentinel = `[drafts-per-person-${RUN_ID}-figure]`;

    // A types into a figure block and leaves it unsaved; the figure draft timer stores it.
    await signIn(page, PERSON_A);
    await openUnit(page, 'goto');
    await openFigures(page);
    await figureBlock(page).fill(figureText(sentinel), { timeout: 10000 });
    await expect
      .poll(() => figDraftKeysHolding(page, sentinel), { timeout: 15000 })
      .toHaveLength(1);
    const [figKeyA] = await figDraftKeysHolding(page, sentinel);
    // Soft, so that on call sites passing someone else's id the run still reaches B's arm below.
    expect.soft(figKeyA.startsWith(`fig-draft:u=${PERSON_A.id}:`), figKeyA).toBe(true);

    // B, on the same computer, opens the same unit: the figure cards are built, and A's text is in none of them.
    await signIn(page, PERSON_B);
    const figuresB = figuresLoaded(page);
    await openUnit(page, 'reload');
    await figuresB;
    await openFigures(page);
    await expect(figureBlock(page)).toBeVisible({ timeout: 10000 });
    expect(await inFigureInputs(page, sentinel)).toBe(false);
    const figValueA = await stored(page, figKeyA);
    expect(figValueA).toContain(sentinel); // still A's, untouched by B's page

    // Control: A comes back, and the block holds A's text again, marked unsaved.
    await signIn(page, PERSON_A);
    const figuresA = figuresLoaded(page);
    await openUnit(page, 'reload');
    await figuresA;
    await expect(figureBlock(page)).toHaveValue(figureText(sentinel), { timeout: 10000 });
    await expect(
      page.locator(`[data-figure-card="${FIGURE}"] li:has([data-block-key="${FIGURE_BLOCK}"])`)
    ).toHaveAttribute('data-block-unsaved', '');
  });

  test('a page that learned A opens nothing for A once B has signed in: it reloads first', async ({
    page,
  }) => {
    test.setTimeout(120000);
    const asked = answerDialogs(page);
    const notices = await recordErrorNotices(page); // across the reload, which a DOM read cannot see past
    const sentinel = `[drafts-per-person-${RUN_ID}-other]`;

    // A leaves a segment draft and a figure draft, then goes to the module list: a page load of its own, which
    // learns A, with no unit open.
    await signIn(page, PERSON_A);
    const picked = await claimedRow(page, ` ${sentinel}`);
    const { segKey, figKey } = await leaveDrafts(page, picked, sentinel);
    await openList(page, PERSON_A);
    const segValue = await stored(page, segKey);
    const figValue = await stored(page, figKey);
    // TV-3: the baselines compared after the open are A's drafts, not two nulls that would compare equal.
    expect(segValue).toContain(sentinel);
    expect(figValue).toContain(sentinel);

    // B signs in on the same computer. A's page is not reloaded: it opens the unit.
    await signIn(page, PERSON_B);
    const beforeOpen = asked.length;
    const noticesBefore = notices.length;
    await page.evaluate(() => {
      window.__pageOfA = true;
    });
    const navigated = page
      .waitForEvent('framenavigated', { predicate: (f) => f === page.mainFrame(), timeout: 15000 })
      .then(
        () => 'reloaded',
        () => 'not reloaded'
      );
    await moduleCard(page).click();
    expect(await navigated).toBe('reloaded');
    await expect(moduleCard(page)).toBeVisible({ timeout: 10000 });
    expect(await page.evaluate(() => window.__pageOfA)).toBeUndefined(); // a new page
    expect(await scopeOf(page, 'seg-draft:')).toBe(`seg-draft:u=${PERSON_B.id}:`); // which knows B

    // B opens the unit on the reloaded page.
    const background = backgroundLoads(page);
    const figures = figuresLoaded(page);
    await moduleCard(page).click();
    await expect(page.locator('#segments-body tr').first()).toBeVisible({ timeout: 10000 });
    await background;
    await figures;
    await openFigures(page);
    await expect(figureBlock(page)).toBeVisible({ timeout: 10000 });
    // Nothing of A's was asked, restored or shown, before the reload or after it (no error notice either, §C307 A2)...
    expect(asked.slice(beforeOpen).filter((m) => !m.startsWith('beforeunload:'))).toEqual([]);
    expect(notices.slice(noticesBefore)).toEqual([]);
    expect(await onPage(page, sentinel)).toBe(false);
    expect(await inFigureInputs(page, sentinel)).toBe(false);
    // ...and A's drafts are as A's page left them: nothing restored, deleted or rewrote them.
    expect(await stored(page, segKey)).toBe(segValue);
    expect(await stored(page, figKey)).toBe(figValue);
  });

  test('a page that cannot ask who is signed in opens nothing: the module list again, one error notice, every draft as it was', async ({
    page,
  }) => {
    test.setTimeout(120000);
    const asked = answerDialogs(page);
    const sentinel = `[drafts-per-person-${RUN_ID}-unknown]`;

    await signIn(page, PERSON_A);
    const picked = await claimedRow(page, ` ${sentinel}`);
    const { segKey, figKey } = await leaveDrafts(page, picked, sentinel);
    await openList(page, PERSON_A); // the page has learned A
    const segValue = await stored(page, segKey);
    const figValue = await stored(page, figKey);
    // TV-3: the baselines compared after the open are A's drafts, not two nulls that would compare equal.
    expect(segValue).toContain(sentinel);
    expect(figValue).toContain(sentinel);

    // From now on the question cannot be answered, and the unit is opened from its card.
    const unitGets = countGets(page, MODULE_URL);
    const me = await failAuthMe(page);
    const beforeOpen = await mark(page, asked);
    await moduleCard(page).click();
    await openEnded(page, asked, beforeOpen);
    // The unit was never asked for, so nothing of it was claimed, rendered or restored...
    expect(unitGets, 'requests to the unit endpoint').toEqual([]);
    expect(me.count).toBeGreaterThan(0); // the page did ask, and got no answer
    // ...the module list is on screen again, the editor pane is not...
    await expect(moduleCard(page)).toBeVisible({ timeout: 10000 });
    await expect(page.locator('#editor-container')).toBeHidden();
    // ...the page said so once, with loadModule's own failure notice, and asked nothing, so offered no draft...
    const askedOpen = asked.slice(beforeOpen.asked).filter((m) => !m.startsWith('beforeunload:'));
    expect((await errorNotices(page)).slice(beforeOpen.notices)).toEqual([unknownError()]);
    expect(askedOpen).toEqual([]);
    // ...and both of A's drafts are as A's page left them.
    expect(await stored(page, segKey)).toBe(segValue);
    expect(await stored(page, figKey)).toBe(figValue);

    // Control, on the same page: the question is answered again, and the same card opens the unit and offers both.
    await page.unroute('**/api/auth/me');
    const beforeAgain = asked.length;
    const backgroundAgain = backgroundLoads(page);
    const figuresAgain = figuresLoaded(page);
    await moduleCard(page).click();
    await backgroundAgain;
    await figuresAgain;
    expect(unitGets).toHaveLength(1); // the counter sees an open that does ask for the unit
    expect(asked.slice(beforeAgain)).toContain(`confirm:${UI.confirm.draftRecovery(1)}`);
    await expect(rowOf(page, picked.segmentId).locator('textarea')).toHaveValue(
      picked.editedContent
    );
    await expect(figureBlock(page)).toHaveValue(figureText(sentinel), { timeout: 10000 });
  });

  test('a unit that could not ask who is signed in is left, by Back or for another unit, with every draft as it was', async ({
    page,
  }) => {
    test.setTimeout(120000);
    const asked = answerDialogs(page);
    const sentinel = `[drafts-per-person-${RUN_ID}-left]`;

    await signIn(page, PERSON_A);
    const picked = await claimedRow(page, ` ${sentinel}`);
    const { segKey, figKey } = await leaveDrafts(page, picked, sentinel);
    await openList(page, PERSON_A); // the page has learned A
    const segValue = await stored(page, segKey);
    const figValue = await stored(page, figKey);
    // TV-3: the baselines compared after the open are A's drafts, not two nulls that would compare equal.
    expect(segValue).toContain(sentinel);
    expect(figValue).toContain(sentinel);

    await failAuthMe(page);
    const beforeOpen = await mark(page, asked);
    await moduleCard(page).click();
    await openEnded(page, asked, beforeOpen);

    // Leave it as a person can. Back, if the page shows it: only an open unit shows it, and a unit opened without
    // its drafts would delete them there (clearDraft sweeps the unit's drafts, unoffered ones too). Then another unit,
    // from the module list, once the question is answered again.
    const backShown = await page.locator('#btn-back').isVisible();
    if (backShown) await page.locator('#btn-back').click();
    await page.unroute('**/api/auth/me');
    const otherLoads = backgroundLoads(page, OTHER_MODULE_URL);
    await page.locator(`.module-card[data-module-id="${OTHER_MODULE}"]`).click();
    await otherLoads;
    await expect(page.locator('#segments-body tr').first()).toBeVisible({ timeout: 10000 });

    // A's drafts of the first unit are as A's page left them...
    expect(await stored(page, segKey)).toBe(segValue);
    expect(await stored(page, figKey)).toBe(figValue);
    // ...because that unit never opened: there was no Back to press.
    expect(backShown).toBe(false);
  });

  test('a reload of an open unit that cannot ask who is signed in keeps the unsaved text, in the pane and stored', async ({
    page,
  }) => {
    test.setTimeout(120000);
    const asked = answerDialogs(page);
    const sentinel = `[drafts-per-person-${RUN_ID}-reload]`;

    // A has the unit open, with text typed into a row and into a figure block, both unsaved and stored.
    await signIn(page, PERSON_A);
    const picked = await claimedRow(page, ` ${sentinel}`);
    const { segKey, figKey } = await leaveDrafts(page, picked, sentinel);

    // The question cannot be answered, and the unit is reloaded (as after a save or a review action).
    const me = await failAuthMe(page);
    const beforeReload = await mark(page, asked);
    await page.evaluate((m) => window.loadModule(m, { force: true }), MODULE);
    const reloadedAt = await page.evaluate(() => Date.now());
    expect(me.count).toBeGreaterThan(0); // the page did ask, and got no answer

    // The segment draft timer has run since: its draft carries a later ts.
    await expect
      .poll(async () => ((await storedDraft(page, segKey)) || {}).ts || 0, { timeout: 15000 })
      .toBeGreaterThan(reloadedAt);
    // The pane is still open and holds both texts...
    await expect(page.locator('#editor-container')).toBeVisible();
    await expect(rowOf(page, picked.segmentId).locator('textarea')).toHaveValue(
      picked.editedContent
    );
    await expect(figureBlock(page)).toHaveValue(figureText(sentinel), { timeout: 10000 });
    // ...and once the figure draft timer has run too, both of A's keys hold them, by value.
    await expect
      .poll(async () => ((await storedDraft(page, figKey)) || {}).ts || 0, { timeout: 15000 })
      .toBeGreaterThan(reloadedAt);
    expect(((await storedDraft(page, segKey)) || {}).drafts).toEqual({
      [picked.segmentId]: picked.editedContent,
    });
    const figures = ((await storedDraft(page, figKey)) || {}).figures || {};
    expect((figures[FIGURE] || {}).blocks).toEqual({ [FIGURE_BLOCK]: figureText(sentinel) });
    // The reload failed as any failed reload does: one error notice, no question, and the module list on screen
    // above the pane.
    expect((await errorNotices(page)).slice(beforeReload.notices)).toEqual([unknownError()]);
    expect(asked.slice(beforeReload.asked).filter((m) => !m.startsWith('beforeunload:'))).toEqual(
      []
    );
    await expect(moduleCard(page)).toBeVisible({ timeout: 10000 });
  });

  test('a page told that nobody is signed in goes to sign-in when it opens a unit, and opens nothing', async ({
    page,
  }) => {
    test.setTimeout(60000);
    // The server lets the page load (its cookie is A's), but the page's own question is answered "nobody": 200 with
    // authenticated false. checkAuth and layout.js send nobody to sign-in on that answer; only opening a unit does.
    await signIn(page, PERSON_A);
    await page.route('**/api/auth/me', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ authenticated: false }),
      })
    );
    // Sign-in itself is stubbed: nothing leaves this machine.
    await page.route('**/api/auth/login**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><p>sign-in</p>',
      })
    );
    /** @type {string[]} */
    const unitGets = [];
    page.on('request', (r) => {
      if (r.method() === 'GET' && new URL(r.url()).pathname === MODULE_URL) unitGets.push(r.url());
    });
    const listUrl = `/editor?book=${BOOK}&chapter=${CHAPTER}`;
    await page.goto(listUrl);
    await expect(moduleCard(page)).toBeVisible({ timeout: 10000 });
    // The page has its answer, and nothing has sent it to sign-in for it (the control for the redirect below).
    expect(await page.evaluate(() => window.userStorage.ready())).toBeNull();
    expect(new URL(page.url()).pathname).toBe('/editor');

    await moduleCard(page).click();
    await page.waitForURL(/\/api\/auth\/login\?redirect=/, { timeout: 10000 });
    expect(new URL(page.url()).searchParams.get('redirect')).toBe(listUrl); // and the way back
    expect(unitGets).toEqual([]); // the unit was never asked for
  });
});
