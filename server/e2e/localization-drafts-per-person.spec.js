// @ts-check
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');

/**
 * §C218: the localization editor keeps each person's unsaved text for them alone, as the segment editor does
 * (drafts-per-person.spec.js). Two people share one computer (one browser context), switching with loginAs:
 *
 * - a draft A typed is not offered to B on the same unit, and is offered to A again (the control);
 * - a page that learned A when it loaded asks again who is signed in when it opens a unit: B now, and it reloads
 *   before it opens or restores anything; unknown, and it opens nothing (ruling R12c): one alert, no request for the
 *   unit, every draft as it was, and on a reload of an open unit the pane keeps its unsaved text and the draft timer
 *   keeps storing it; nobody known at all, and it goes to sign-in;
 * - a reload of the open unit keeps its unsaved text as the draft and the restore offers it: after a conflict, though
 *   the draft timer ticks while the reload fetches (PRE-LOC-1), and text typed while the reload waited for the answer
 *   who is signed in (LOSS-F2).
 *
 * The unit's endpoints are STUBBED with page.route, as localization-category.spec.js does (the fixture book's faithful
 * files exist only as a side effect of other specs). Nothing is written to the server: the stubbed saves are
 * captured, and each test asserts that none was sent (the 60 s autosave would otherwise clear the draft it watches),
 * except the conflict test, whose one save its own stub answers 409.
 *
 * Where a test needs the 5 s draft timer to tick at a chosen moment, installDraftTicker captures that one timer, and
 * the test ticks it (tickDrafts); every other timer of the page runs as usual.
 *
 * The person ids (32000-33999) and usernames are this spec's own. The id ranges were checked against every other
 * spec's on 2026-12-12.
 */
const UI = new Function(
  `${fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'ui-strings.js'), 'utf8')}; return UI;`
)();

const BOOK = '__e2e-fixture__';
const CHAPTER = '1';
const MODULE = 'm68664';
const SEG = `${MODULE}:para:c218-loc`;
const SEG_CSS = SEG.replace(/[^a-zA-Z0-9-]/g, '_'); // edCssId()
const API = `/api/localization-editor/${BOOK}`;
const MODULE_PATH = `${API}/${CHAPTER}/${MODULE}`;
const FAITHFUL = 'Hitinn var 50 °F.';

const RUN_ID = Date.now();
const PERSON_A = { id: 32000 + (RUN_ID % 1000), username: `e2e-locdrafts-a-${RUN_ID}` };
const PERSON_B = { id: 33000 + (RUN_ID % 1000), username: `e2e-locdrafts-b-${RUN_ID}` };

/** @param {import('@playwright/test').Page} page @param {{id: number, username: string}} person */
const signIn = (page, person) =>
  loginAs(page, 'admin', person.id, { username: person.username, name: person.username });

/** The text a test types into the segment: its sentinel, so it can be told from every other run's. */
const typedText = (sentinel) => `${FAITHFUL} ${sentinel}`;

/**
 * The one alert of an open that could not ask who is signed in (R12c): edLoadModule's own failure alert, with an
 * existing string as its cause. A missing key would make both sides "…undefined", so its presence is asserted.
 */
function unknownAlert() {
  expect(typeof UI.pipeline.connectionLost).toBe('string');
  expect(UI.pipeline.connectionLost.length).toBeGreaterThan(0);
  return `alert:${UI.common.errorLoading}${UI.pipeline.connectionLost}`;
}

const moduleData = () => ({
  book: BOOK,
  chapter: 1,
  moduleId: MODULE,
  hasLocalized: false,
  lastModified: null,
  title: 'Stub module',
  segments: [
    {
      segmentId: SEG,
      moduleId: MODULE,
      segmentType: 'para',
      en: 'The temperature was 50 °F.',
      faithful: FAITHFUL,
      localized: '',
      hasLocalized: false,
      hasFaithful: true,
    },
  ],
  equations: {},
  segmentCount: 1,
  faithfulCount: 1,
  localizedCount: 0,
});

/** Stub the chapter's module list and the unit's endpoints; return the captured save bodies (expected to stay empty). */
async function stubModule(page) {
  const captured = { save: [], saveAll: [] };
  await page.route(`**${API}/${CHAPTER}`, (route) =>
    route.fulfill({
      json: {
        modules: [
          {
            moduleId: MODULE,
            title: 'Stub module',
            section: '1.1',
            hasFaithful: true,
            hasLocalized: false,
          },
        ],
      },
    })
  );
  await page.route(`**${MODULE_PATH}`, (route) => route.fulfill({ json: moduleData() }));
  await page.route(`**${MODULE_PATH}/history*`, (route) =>
    route.fulfill({ json: { history: [] } })
  );
  await page.route(`**${MODULE_PATH}/pending-edits`, (route) =>
    route.fulfill({ json: { enforceLocalizationReview: false, edits: [] } })
  );
  await page.route(`**${MODULE_PATH}/save`, (route) => {
    captured.save.push(route.request().postDataJSON());
    return route.fulfill({ json: { success: true, lastModified: 1 } });
  });
  await page.route(`**${MODULE_PATH}/save-all`, (route) => {
    const body = route.request().postDataJSON();
    captured.saveAll.push(body);
    return route.fulfill({
      json: { success: true, saved: body.segments.length, lastModified: 1 },
    });
  });
  return captured;
}

/** The unit's entry on the module list. @param {import('@playwright/test').Page} page */
const moduleItem = (page) => page.locator('#modules-list .module-item.clickable');
/** The unit's one segment textarea. @param {import('@playwright/test').Page} page */
const segmentBox = (page) => page.locator(`#ta-${SEG_CSS}`);

/** On the page as it is: choose the book and the chapter, and wait for the module list. */
async function chooseChapter(page) {
  await page.waitForLoadState('networkidle');
  await page.locator('#ed-book-select').selectOption(BOOK);
  const chapterSelect = page.locator('#ed-chapter-select');
  await expect
    .poll(() => chapterSelect.locator('option').count(), { timeout: 10000 })
    .toBeGreaterThan(1);
  await chapterSelect.selectOption(CHAPTER);
  await expect(moduleItem(page)).toBeVisible({ timeout: 10000 });
}

/**
 * A page load of its own with the chapter's module list and no unit open, so a draft an earlier page stored is off
 * screen. Returns once the page has learned who is signed in (saveRetry asks at load).
 * @param {import('@playwright/test').Page} page @param {{id: number}} person
 */
async function openList(page, person) {
  await page.goto('/localization');
  await chooseChapter(page);
  await expect
    .poll(() => page.evaluate(() => window.userStorage.userId()), { timeout: 10000 })
    .toBe(String(person.id));
}

/** Open the unit from the module list; returns once its segment row is on screen. */
async function openUnit(page) {
  await moduleItem(page).click();
  await expect(page.locator(`#row-${SEG_CSS}`)).toBeVisible({ timeout: 10000 });
}

/** The page's per-person key namespace for `ns`, once it knows who is signed in. */
const scopeOf = (page, ns) =>
  page.evaluate(async (n) => {
    await window.userStorage.ready();
    return window.userStorage.scope(n);
  }, ns);

/** Every loc-draft key, of anyone, whose value holds `text`. */
const draftKeysHolding = (page, text) =>
  page.evaluate(
    (t) =>
      Object.keys(localStorage).filter(
        (k) => k.startsWith('loc-draft:') && (localStorage.getItem(k) || '').includes(t)
      ),
    text
  );

/** The value stored under `key`, byte for byte, or null. */
const stored = (page, key) => page.evaluate((k) => localStorage.getItem(k), key);

/** The draft stored under `key`, parsed ({ts, changes}), or null. */
const storedDraft = (page, key) =>
  page.evaluate((k) => {
    try {
      return JSON.parse(localStorage.getItem(k) || 'null');
    } catch {
      return null;
    }
  }, key);

/** Whether any textarea's value, or the page's text, holds `text`: a restored draft lives in a textarea's value. */
const onPage = (page, text) =>
  page.evaluate(
    (t) =>
      [...document.querySelectorAll('textarea')].some((ta) => ta.value.includes(t)) ||
      document.body.innerText.includes(t),
    text
  );

/**
 * A opens the unit, types into its segment and leaves the text unsaved; the draft timer stores it. Returns the key.
 * The wait accepts a draft key of anyone's, so that on code writing an unscoped key the run still reaches the arm
 * that tests it. `tick`: the page's draft timer is the test's (installDraftTicker), so one tick stores the text.
 * @param {import('@playwright/test').Page} page
 */
async function leaveDraft(page, sentinel, { tick = false } = {}) {
  await openList(page, PERSON_A);
  await openUnit(page);
  await segmentBox(page).fill(typedText(sentinel));
  if (tick) expect(await tickDrafts(page)).toBe(1); // the open unit's one draft timer
  await expect.poll(() => draftKeysHolding(page, sentinel), { timeout: 15000 }).toHaveLength(1);
  const [key] = await draftKeysHolding(page, sentinel);
  return key;
}

/**
 * From now on the page's question "who is signed in" cannot be answered: /api/auth/me answers 500. Returns a counter
 * of the answers served, so a test can show the page asked. Installed only once the page is loaded: layout.js asks the
 * same endpoint before the page lists any book.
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
 * A deterministic draft timer. On this page the localization editor's draft timer (setInterval(edSaveDraft, 5000)) is
 * captured instead of scheduled: it ticks only when the test calls tickDrafts, which runs every draft timer still
 * live (not cleared) and returns how many ran. Every other timer of the page runs as usual. Install before the page
 * loads.
 * @param {import('@playwright/test').Page} page
 */
async function installDraftTicker(page) {
  await page.addInitScript(() => {
    const realSetInterval = window.setInterval;
    const realClearInterval = window.clearInterval;
    /** @type {Map<number, Function>} */
    const live = new Map();
    let nextId = 1e9; // far above the browser's own timer ids
    // @ts-ignore - the page's own timers, wrapped for this one callback
    window.setInterval = function (fn, ms, ...rest) {
      if (typeof fn === 'function' && fn.name === 'edSaveDraft') {
        const id = nextId++;
        live.set(id, fn);
        return id;
      }
      return realSetInterval.call(window, fn, ms, ...rest);
    };
    window.clearInterval = function (id) {
      if (typeof id === 'number' && live.delete(id)) return;
      realClearInterval.call(window, id);
    };
    // @ts-ignore - the test's handle
    window.__draftTicker = {
      tick() {
        const ticks = [...live.values()];
        ticks.forEach((fn) => fn());
        return ticks.length;
      },
    };
  });
}

/** One tick of every live draft timer on the page (installDraftTicker); resolves how many ticked. */
// @ts-ignore - set by installDraftTicker
const tickDrafts = (page) => page.evaluate(() => window.__draftTicker.tick());

/**
 * From now on every request matching `pattern` waits until release() is called, then goes on to the handler
 * registered before this one (a stub) or to the server. `arrived` resolves when the first one comes in.
 * @param {import('@playwright/test').Page} page @param {string} pattern
 */
async function holdRequests(page, pattern) {
  /** @type {() => void} */
  let release = () => {};
  const released = new Promise((resolve) => (release = () => resolve(undefined)));
  /** @type {() => void} */
  let arrive = () => {};
  const arrived = new Promise((resolve) => (arrive = () => resolve(undefined)));
  await page.route(pattern, async (route) => {
    arrive();
    await released;
    await route.fallback();
  });
  return { arrived, release };
}

/** The unit's /history answer: the last request of an open before it renders the unit and looks for drafts. */
const historyAnswered = (page) =>
  page.waitForResponse((r) => new URL(r.url()).pathname === `${MODULE_PATH}/history`, {
    timeout: 20000,
  });

/** Every GET to exactly `pathname` (the unit's own endpoint, not its /history or /pending-edits). */
function countGets(page, pathname) {
  /** @type {string[]} */
  const gets = [];
  page.on('request', (r) => {
    if (r.method() === 'GET' && new URL(r.url()).pathname === pathname) gets.push(r.url());
  });
  return gets;
}

/** Accept every dialog (leaving a page with unsaved text asks, a failed open alerts, the restore question asks). */
function answerDialogs(page) {
  /** @type {string[]} */
  const asked = [];
  page.on('dialog', (d) => {
    asked.push(`${d.type()}:${d.message()}`);
    d.accept().catch(() => {});
  });
  return asked;
}

/** What the page asked since `from`, leaving out the beforeunload question. */
const askedSince = (asked, from) => asked.slice(from).filter((m) => !m.startsWith('beforeunload:'));

test.describe('§C218: unsaved localization text stays with the person who typed it', () => {
  test('a draft is offered only to the person who typed it', async ({ page }) => {
    test.setTimeout(90000);
    const asked = answerDialogs(page);
    const captured = await stubModule(page);
    const sentinel = `[locdrafts-${RUN_ID}-draft]`;

    // A types into the segment and leaves the text unsaved; the draft timer stores it.
    await signIn(page, PERSON_A);
    const keyA = await leaveDraft(page, sentinel);
    const scopeA = await scopeOf(page, 'loc-draft:');
    expect(scopeA).toBe(`loc-draft:u=${PERSON_A.id}:`); // the page knows A
    // Soft, so that on code that writes the bare key the run still reaches B's arm below.
    expect.soft(keyA.startsWith(scopeA), keyA).toBe(true);

    // B, on the same computer, opens the same unit.
    await signIn(page, PERSON_B);
    const beforeB = asked.length;
    await openList(page, PERSON_B);
    await openUnit(page);
    expect(await scopeOf(page, 'loc-draft:')).toBe(`loc-draft:u=${PERSON_B.id}:`); // the page knows B
    expect(askedSince(asked, beforeB)).toEqual([]); // no restore prompt, and nothing else asked
    expect(await onPage(page, sentinel)).toBe(false);
    // The draft is still there, under A's key: B's page neither offered it nor removed it.
    expect(await draftKeysHolding(page, sentinel)).toEqual([keyA]);

    // Control: A comes back, and is offered the draft.
    await signIn(page, PERSON_A);
    const beforeA = asked.length;
    await openList(page, PERSON_A);
    await openUnit(page);
    expect(asked.slice(beforeA)).toContain(`confirm:${UI.confirm.draftRecovery(1)}`);
    await expect(segmentBox(page)).toHaveValue(typedText(sentinel));
    expect([captured.save, captured.saveAll]).toEqual([[], []]); // nothing was saved, so nothing cleared the draft
  });

  test('a page that learned A opens nothing for A once B has signed in: it reloads first', async ({
    page,
  }) => {
    test.setTimeout(90000);
    const asked = answerDialogs(page);
    const captured = await stubModule(page);
    const sentinel = `[locdrafts-${RUN_ID}-other]`;

    // A leaves a draft, then goes to the module list: a page load of its own, which learns A, with no unit open.
    await signIn(page, PERSON_A);
    const keyA = await leaveDraft(page, sentinel);
    await openList(page, PERSON_A);
    const valueA = await stored(page, keyA);
    expect(valueA).toContain(sentinel); // the baseline holds the draft

    // B signs in on the same computer. A's page is not reloaded: it opens the unit.
    await signIn(page, PERSON_B);
    const unitGets = countGets(page, MODULE_PATH);
    const beforeOpen = asked.length;
    await page.evaluate(() => {
      window.__pageOfA = true;
    });
    const navigated = page
      .waitForEvent('framenavigated', { predicate: (f) => f === page.mainFrame(), timeout: 15000 })
      .then(
        () => 'reloaded',
        () => 'not reloaded'
      );
    await moduleItem(page).click();
    expect(await navigated).toBe('reloaded');
    await page.waitForLoadState('load');
    expect(await page.evaluate(() => window.__pageOfA)).toBeUndefined(); // a new page
    expect(await scopeOf(page, 'loc-draft:')).toBe(`loc-draft:u=${PERSON_B.id}:`); // which knows B
    expect(unitGets, 'requests to the unit endpoint before the reload').toEqual([]); // A's page never asked for it

    // B opens the unit on the reloaded page.
    await chooseChapter(page);
    await openUnit(page);
    expect(unitGets).toHaveLength(1); // the counter sees an open that does ask for the unit
    // Nothing of A's was asked, restored or shown, before the reload or after it...
    expect(askedSince(asked, beforeOpen)).toEqual([]);
    expect(await onPage(page, sentinel)).toBe(false);
    // ...and A's draft is as A's page left it: nothing restored, deleted or rewrote it.
    expect(await stored(page, keyA)).toBe(valueA);
    expect([captured.save, captured.saveAll]).toEqual([[], []]);
  });

  test('a page that cannot ask who is signed in opens nothing: one alert, no request for the unit, the draft as it was', async ({
    page,
  }) => {
    test.setTimeout(90000);
    const asked = answerDialogs(page);
    const captured = await stubModule(page);
    const sentinel = `[locdrafts-${RUN_ID}-unknown]`;

    await signIn(page, PERSON_A);
    const keyA = await leaveDraft(page, sentinel);
    await openList(page, PERSON_A); // the page has learned A
    const valueA = await stored(page, keyA);
    expect(valueA).toContain(sentinel); // the baseline holds the draft

    // From now on the question cannot be answered, and the unit is opened from the list.
    const unitGets = countGets(page, MODULE_PATH);
    const me = await failAuthMe(page);
    const beforeOpen = asked.length;
    await moduleItem(page).click();
    // A failed open alerts as its last act.
    await expect.poll(() => askedSince(asked, beforeOpen).length, { timeout: 15000 }).toBe(1);
    // The unit was never asked for, so nothing of it was claimed, rendered or restored...
    expect(unitGets, 'requests to the unit endpoint').toEqual([]);
    expect(me.count).toBeGreaterThan(0); // the page did ask, and got no answer
    await expect(page.locator('#editor-container')).toBeHidden();
    // ...the page said so once, with edLoadModule's own failure alert, and offered no draft...
    expect(askedSince(asked, beforeOpen)).toEqual([unknownAlert()]);
    // ...and A's draft is as A's page left it.
    expect(await stored(page, keyA)).toBe(valueA);

    // Control, on the same page: the question is answered again; the chapter's list is asked for again (the failed
    // open left its loading spinner where the list was), and the unit opens and offers the draft.
    await page.unroute('**/api/auth/me');
    const beforeAgain = asked.length;
    await chooseChapter(page);
    await openUnit(page);
    expect(unitGets).toHaveLength(1); // the counter sees an open that does ask for the unit
    expect(asked.slice(beforeAgain)).toContain(`confirm:${UI.confirm.draftRecovery(1)}`);
    await expect(segmentBox(page)).toHaveValue(typedText(sentinel));
    expect([captured.save, captured.saveAll]).toEqual([[], []]);
  });

  test('a reload of an open unit that cannot ask who is signed in keeps the unsaved text, in the pane and stored', async ({
    page,
  }) => {
    test.setTimeout(90000);
    const asked = answerDialogs(page);
    const captured = await stubModule(page);
    const sentinel = `[locdrafts-${RUN_ID}-reload]`;

    // A has the unit open, with text typed into its segment, unsaved and stored.
    await signIn(page, PERSON_A);
    const keyA = await leaveDraft(page, sentinel);

    // The question cannot be answered, and the unit is reloaded (as after a review action or a conflict).
    const me = await failAuthMe(page);
    const beforeReload = asked.length;
    await page.evaluate((m) => window.edLoadModule(m), MODULE);
    const reloadedAt = await page.evaluate(() => Date.now());
    expect(me.count).toBeGreaterThan(0); // the page did ask, and got no answer

    // The draft timer has run since: the draft carries a later ts, and still holds the text, by value.
    await expect
      .poll(async () => ((await storedDraft(page, keyA)) || {}).ts || 0, { timeout: 15000 })
      .toBeGreaterThan(reloadedAt);
    expect(((await storedDraft(page, keyA)) || {}).changes).toEqual({
      [SEG]: { content: typedText(sentinel), category: '' },
    });
    // The pane is still open and holds the text, still counted as unsaved...
    await expect(page.locator('#editor-container')).toBeVisible();
    await expect(segmentBox(page)).toHaveValue(typedText(sentinel));
    await expect(segmentBox(page)).toHaveClass(/modified/);
    // ...and the reload failed as any failed open does: one alert.
    expect(askedSince(asked, beforeReload)).toEqual([unknownAlert()]);
    expect([captured.save, captured.saveAll]).toEqual([[], []]);
  });

  test('a version restore offers no pre-restore draft, even while the question who is signed in waits', async ({
    page,
  }) => {
    test.setTimeout(90000);
    const asked = answerDialogs(page);
    const captured = await stubModule(page);
    await page.route(`**${MODULE_PATH}/versions`, (route) =>
      route.fulfill({
        json: {
          versions: [
            { version: 2, applied_by: 'x', applied_at: '2026-12-01T00:00:00Z', segments: 1 },
            { version: 1, applied_by: 'x', applied_at: '2026-11-01T00:00:00Z', segments: 1 },
          ],
        },
      })
    );
    /** @type {string[]} */
    const restores = [];
    await page.route(`**${MODULE_PATH}/restore/*`, (route) => {
      restores.push(new URL(route.request().url()).pathname);
      return route.fulfill({ json: { lastModified: 2, snapshotVersion: 3 } });
    });
    const sentinel = `[locdrafts-${RUN_ID}-version]`;
    await installDraftTicker(page);

    // A has the unit open, with text typed into its segment, unsaved and stored.
    await signIn(page, PERSON_A);
    await leaveDraft(page, sentinel, { tick: true });

    // From now on the answer to "who is signed in" waits for the test, and the draft timer ticks while the reload
    // after the restore waits for it.
    const me = await holdRequests(page, '**/api/auth/me');
    const beforeRestore = asked.length;
    const reloaded = historyAnswered(page);
    await page.locator('#ed-btn-history').click();
    await page.locator('.vh-restore[data-version="1"]').click();
    await me.arrived; // the reload asks, and waits
    const ticked = await tickDrafts(page);
    me.release();
    await reloaded; // the reload's last request before it renders and looks for drafts

    expect(restores).toEqual([`${MODULE_PATH}/restore/1`]);
    expect(ticked).toBe(1); // the witness for the nulls below: the draft timer did tick while the reload waited
    // The pane shows the unit as the server holds it, and the text typed before the restore was not offered again.
    await expect(segmentBox(page)).toHaveValue(FAITHFUL);
    expect(asked.slice(beforeRestore)).not.toContain(`confirm:${UI.confirm.draftRecovery(1)}`);
    expect(await draftKeysHolding(page, sentinel)).toEqual([]);
    expect([captured.save, captured.saveAll]).toEqual([[], []]);
  });

  test('a page told that nobody is signed in goes to sign-in when it opens a unit, and opens nothing', async ({
    page,
  }) => {
    test.setTimeout(60000);
    answerDialogs(page);
    const captured = await stubModule(page);
    await signIn(page, PERSON_A);
    // A first load as A: layout.js keeps its answer for 60 s (sessionStorage), and the page lists books only once
    // layout.js has a person. The page's own question is then answered "nobody" (200, authenticated false), and the
    // page is loaded again: the list shows, and userStorage has learned nobody.
    await page.goto('/localization');
    await page.waitForLoadState('networkidle');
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
    const unitGets = countGets(page, MODULE_PATH);
    await page.reload();
    await chooseChapter(page);
    // The page has its answer, and nothing has sent it to sign-in for it (the control for the redirect below).
    expect(await page.evaluate(() => window.userStorage.ready())).toBeNull();
    expect(new URL(page.url()).pathname).toBe('/localization');

    await moduleItem(page).click();
    await page.waitForURL(/\/api\/auth\/login\?redirect=/, { timeout: 10000 });
    expect(new URL(page.url()).searchParams.get('redirect')).toBe('/localization'); // and the way back
    expect(unitGets).toEqual([]); // the unit was never asked for
    expect([captured.save, captured.saveAll]).toEqual([[], []]);
  });

  test('a conflict reload keeps the draft its question promised, though the draft timer ticks during the reload (PRE-LOC-1)', async ({
    page,
  }) => {
    test.setTimeout(90000);
    await installDraftTicker(page);
    const asked = answerDialogs(page);
    const captured = await stubModule(page);
    const sentinel = `[locdrafts-${RUN_ID}-conflict]`;

    // A has the unit open, with text typed into its segment, unsaved and stored.
    await signIn(page, PERSON_A);
    await leaveDraft(page, sentinel, { tick: true });

    // Saving answers 409: someone else changed the unit. The page asks to reload, promising to keep the unsaved text as
    // a draft, and reloads; the reload's request for the unit waits for the test, and the draft timer ticks meanwhile.
    /** @type {unknown[]} */
    const conflicts = [];
    await page.route(`**${MODULE_PATH}/save-all`, (route) => {
      conflicts.push(route.request().postDataJSON());
      return route.fulfill({ status: 409, json: { error: 'conflict', message: 'stub' } });
    });
    const unitFetch = await holdRequests(page, `**${MODULE_PATH}`);
    const reloaded = historyAnswered(page);
    const beforeSave = asked.length;
    await page.locator('#btn-save-all').click();
    await unitFetch.arrived; // the reload has emptied the pending changes and asks for the unit
    const tickedDuringReload = await tickDrafts(page);
    unitFetch.release();
    await reloaded;

    // The restore offers the draft the question promised, and the text comes back.
    await expect
      .poll(() => askedSince(asked, beforeSave), { timeout: 10000 })
      .toContain(`confirm:${UI.confirm.draftRecovery(1)}`);
    await expect(segmentBox(page)).toHaveValue(typedText(sentinel));
    // It was the conflict's reload: one save, answered 409, and the question that promised the draft.
    expect(conflicts).toHaveLength(1);
    expect(
      askedSince(asked, beforeSave).filter((m) =>
        m.endsWith('(Óvistaðar breytingar þínar verða geymdar sem drög.)')
      )
    ).toHaveLength(1);
    // The reload stopped the draft timer before it emptied the pending changes, so the tick found none live; the
    // control: once the unit is open again, its new timer ticks and stores the restored text.
    expect(tickedDuringReload).toBe(0);
    expect(await tickDrafts(page)).toBe(1);
    expect(await draftKeysHolding(page, sentinel)).toHaveLength(1);
    expect([captured.save, captured.saveAll]).toEqual([[], []]);
  });

  test('a reload of the open unit keeps text typed while it waited for the answer who is signed in (LOSS-F2)', async ({
    page,
  }) => {
    test.setTimeout(90000);
    await installDraftTicker(page);
    const asked = answerDialogs(page);
    const captured = await stubModule(page);
    const sentinel = `[locdrafts-${RUN_ID}-typed]`;
    const later = `${sentinel}-later`;

    // A has the unit open, with text typed into its segment, unsaved and stored.
    await signIn(page, PERSON_A);
    await leaveDraft(page, sentinel, { tick: true });

    // The unit is reloaded (as after a conflict or a review action) while the answer who is signed in waits, and A
    // types more meanwhile. The draft timer does not tick: the later text is in the page's memory only.
    const me = await holdRequests(page, '**/api/auth/me');
    const reloaded = historyAnswered(page);
    const beforeReload = asked.length;
    await page.evaluate((m) => {
      // @ts-ignore - the page's own global; not awaited, so the reload goes on while the test types
      window.edLoadModule(m);
    }, MODULE);
    await me.arrived;
    await segmentBox(page).fill(typedText(later));
    me.release();
    await reloaded;

    // The restore offers the text as it was when the reload went ahead, the later text included.
    await expect
      .poll(() => askedSince(asked, beforeReload), { timeout: 10000 })
      .toContain(`confirm:${UI.confirm.draftRecovery(1)}`);
    await expect(segmentBox(page)).toHaveValue(typedText(later));
    expect([captured.save, captured.saveAll]).toEqual([[], []]);
  });
});
