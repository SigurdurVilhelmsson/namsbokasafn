// @ts-check
const fs = require('fs');
const { test, expect } = require('@playwright/test');
const Database = require('better-sqlite3');
const { getTestToken, loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');
const { installPresence, setPresence } = require('./helpers/presence');
const CAL = require('./calibration-paths');
const { CALIBRATION_TEXT } = require('./calibration-text');
const {
  CALIBRATION_BOOK,
  HELD_CHAPTER,
  HELD_MODULE,
  UNHELD_CHAPTER,
  UNHELD_MODULE,
  CALIBRATION_EDITORS,
  roleOf,
} = require('./calibration-seed');
const { readCalibrationRows } = require('../scripts/b1-calibration-report');
const { computeActiveTime } = require('../lib/b1ActiveTime');
const { B1_PARAMS } = require('../lib/b1Params');
const { monitorTickWait } = require('./helpers/monitor-window');
const { openMore } = require('./helpers/edit-box');

/**
 * The B1 scripted calibration (design §8.4): the real tick client (public/js/activity-ticks.js) against the real server,
 * started on a throwaway database by calibration-server.js (the `b1-calibration` webServer in playwright.config.js).
 * Each case drives a page with a known timeline, reads the throwaway research file, runs computeActiveTime and compares
 * the computed active time with the case's truth BY VALUE. A row count is never the evidence.
 *
 * "Call N" in this file is a numbered call in the plan's "Calls beyond the spec":
 * docs/superpowers/plans/2026-11-30-b1-pr3-distance-active-time-calibration.md.
 *
 * - **A failing case is a finding about PR 2's client or server** (the plan's global constraints). Its truth, the
 *   one-tick tolerance and its emulation are never adjusted to make it pass; each case attaches the rows it read.
 * - **The tolerance is strict: |computed − truth| < one tick (5000 ms).** The client's durations are exact under
 *   page.clock, so a correct chain computes the truth itself; an error of a whole tick is the signature of a defect
 *   (b1ActiveTime's `− durMs` dropped computes the idle case exactly one tick short), and an inclusive bound would
 *   pass it.
 * - **The analysis parameters are this calibration's test values, not proposals** (P15 items 2, 3 and 6 are not
 *   ruled): idleThresholdMs 30000, lookupLimitMs 60000, lossLimitShare null; tickMs 5000 and idleCapMs from the
 *   session answer.
 * - **The clock.** `page.clock` drives the page's timers, performance.now() and Date.now() together. It is installed
 *   before the page loads and runs freely while the unit opens: the segment editor's URL autoload polls with
 *   setTimeout every 100 ms, so with the clock paused from the start the page never reaches its unit and never asks for
 *   a session (measured 2026-11-30). Once the session has begun the clock is paused, before the first tick, and the
 *   timeline is measured from the session's begin, which the client stores as `startMs` (Date.now() at begin, the same
 *   instant its tick interval is anchored on) in its local-storage entry. From there `runFor` moves time only as the
 *   case says, and `runFor` (not fastForward, which coalesces) fires the 5 s interval once per tick.
 * - **Activity** is trusted: page.keyboard typing into an open pane's textarea in the segment editor (keydown and input),
 *   a Shift key on the book glossary page. Nothing is saved, and no case writes to the real books/ tree: measured on
 *   2026-12-01 over the whole project, no file or directory under books/ was newer than a stamp taken before the run,
 *   while the cases' first serves recorded their openings in the throwaway sessions.db (register §C272). No case
 *   navigates away from a pane with unsaved text, which would raise the editor's beforeunload prompt.
 * - **Flushing.** The client POSTs its queue from the tick timer, one POST at a time. A case flushes at a tick boundary:
 *   it waits until no ticks POST is in flight, then crosses the boundary and waits for that POST's 204. The batch must
 *   carry the boundary's tick, or the harness, not PR 2, failed (asserted so).
 * - **Presence** is emulated by helpers/presence.js (call 9): headless Chromium reports every page visible and focused,
 *   so an away, a blur or an unfocused tab exists only through the shim. Each case says what it emulates; the cases
 *   that leave presence alone still install the shim, so every page starts from the same state. The shim's events are
 *   untrusted, and the client counts only trusted events as activity: a return adds no act and does not reset idleness
 *   (the hidden-tab case checks this in its rows).
 * - **The clock belongs to the context, not the page** (Playwright's page.clock is its context's clock; measured
 *   2026-11-30): runFor moves every page of a context together, and a second install() resets every page's Date.now() to
 *   its time, so a second page never installs. A segment editor or book glossary page opened while the clock is paused
 *   never asks for a session (its loading waits on timers), while the consent page renders. So a second ticking page
 *   in one context is loaded before the clock is paused (the second-tab and killed-tab cases), or the clock is resumed
 *   for it once the first page has stopped ticking (the blocked-beacon and killed-tab cases' last page).
 * - **Step 1 of the plan's Task 7, measured 2026-11-30 on this server:**
 *   - **page.close() fires pagehide.** With page.close(), and with page.close({runBeforeUnload: true}), the segment
 *     editor's entry turned `ended`, and the server received the partial tick (seq 3, 2500 ms) and an end row 3. So
 *     page.close() is an ordinary close, not a kill. A CDP `Page.crash` is a kill: the entry stayed unmarked, nothing
 *     after seq 2 arrived, no end row was written, and a second page of the same context stayed alive. The killed-tab
 *     case kills with Page.crash.
 *   - **A getHandle() caller can run during a segment-editor load.** A load requests auth/me, books/list, two chapter
 *     lists, the chapter, the unit, research/session, terms, repetitions, figures and figure images. Of these only the
 *     unit's GET can reach getHandle(): at a unit's first serve to a member assigned to its chapter in a study book it
 *     records the opening and emits the `module-opened` research event (researchLog.record → writeEvent →
 *     getHandle). Over six loads one such event was written; the session route uses peekHandle only. So the outage
 *     case opens a unit in a chapter its editor is not assigned (no opening, no event), which keeps its window free
 *     of getHandle() callers in any case order. The one caller left is the outage monitor's real 5-minute timer.
 *     Its start is bracketed by two stamps calibration-server.js writes either side of loading index.js, so the
 *     case waits out any tick its window could reach (helpers/monitor-window.js); it still detects one in the
 *     server's log, in case the bracket is ever wrong.
 * - **One consenting editor per case** (call 13; calibration-seed.js), consented through the real route (call 12).
 * - **A case runs once per server.** Its editor's sessions stay in the research file, so a second run of the same case
 *   against the same server (`--retries`, `--repeat-each`) puts a second session of that editor on the same page time,
 *   and overlap netting (design §8.3) leaves it about 0 active. That is not a PR 2 finding, so every case asserts the
 *   overlap it expects BEFORE its values, labelled as the harness's: such a rerun fails there, naming its cause. Each
 *   run of the project starts a fresh server and directory.
 */

const T0 = Date.UTC(2026, 0, 12, 9, 0, 0); // a fixed page time, never the real clock
const HOUR_MS = 3600000;
const TICK_MS = 5000; // the session answer must say the same (asserted in openPage)
const PARAMS = {
  idleThresholdMs: 30000,
  lookupLimitMs: 60000,
  tickMs: TICK_MS,
  lossLimitShare: null,
};
const KEY_EVERY_MS = 2000;
// The outage case's window, from its decision to start to its last check, is a page load and two clock runs: under a
// second measured (its note records awayMs and windowMs). Ample room for it, and for a tick having drifted late.
const OUTAGE_WINDOW_MS = 30000;
const MONITOR_DRIFT_MS = 5000;
/**
 * How long after the session's begin the clock is paused: before the first tick, after the page has settled. Later, but
 * still before the first tick, when another page's tick falls in the way (openPage).
 */
const PAUSE_AFTER_BEGIN_MS = 2000;
/** The least real time left before the pause point when the pause is asked for. */
const PAUSE_MARGIN_MS = 500;
const BASE_URL = `http://localhost:${CAL.port}`;
const LINE = '#research-capture-line';

/**
 * The token's `sub` as production mints it: a string (services/auth.js createToken takes it from the Microsoft account
 * id). Every research route reads a whole-number `sub` as its string too (lib/researchProviderId.js, §C273); before that
 * fix the session route refused one (measured 2026-11-30: `{capture: false}` for every consenting editor), and the cases
 * keep production's shape.
 * @param {{providerId: number|string}} editor
 * @returns {string}
 */
const subOf = (editor) => String(editor.providerId);

const unitUrl = (chapter, moduleId) =>
  `/editor?book=${CALIBRATION_BOOK}&chapter=${chapter}&module=${moduleId}`;
// A second unit of HELD_CHAPTER, opened only by the withdrawal case (see that case).
const WITHDRAWAL_MODULE = 'm68667';
const GLOSSARY_URL = `/book-glossary?book=${CALIBRATION_BOOK}`;

/** |computed − truth| < one tick (see the header). */
function expectWithinOneTick(computed, truth, what) {
  expect(
    Math.abs(computed - truth),
    `${what}: computed ${computed} ms, truth ${truth} ms (must differ by less than ${TICK_MS} ms)`
  ).toBeLessThan(TICK_MS);
}

/** Times from `from` (exclusive) to `to` (inclusive) at every multiple of `every`, all measured from the begin. */
const everyFrom = (from, to, every) => {
  const out = [];
  for (let t = Math.floor(from / every) * every + every; t <= to; t += every) out.push(t);
  return out;
};

/**
 * Counts the page's ticks POSTs in flight and sent, and its session requests (`sessionAsks`). A beacon sent as a page
 * is left is not seen (activity-ticks.spec.js's header); the cases that leave a page read the research file instead.
 */
function trackTickPosts(page) {
  const tracker = { inFlight: 0, sent: 0, sessionAsks: 0 };
  const isTicks = (req) => req.method() === 'POST' && req.url().endsWith('/api/research/ticks');
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().endsWith('/api/research/session')) {
      tracker.sessionAsks += 1;
    }
    if (!isTicks(req)) return;
    tracker.inFlight += 1;
    tracker.sent += 1;
  });
  const done = (req) => {
    if (isTicks(req)) tracker.inFlight -= 1;
  };
  page.on('requestfinished', done);
  page.on('requestfailed', done);
  return tracker;
}

const isSessionPost = (r) =>
  r.request().method() === 'POST' && r.url().endsWith('/api/research/session');
const isTicksPost = (r) =>
  r.request().method() === 'POST' && r.url().endsWith('/api/research/ticks');

/**
 * A signed-in page for one case's editor, with presence emulated, and a tracker of its ticks POSTs. Resolves once the
 * page has been asked to load `url`, with the session answer.
 * - `installClock` (default true) installs the context's clock at `t0`. Only a context's first page may: the clock
 *   is the context's, and a second install resets every page's time (see the header).
 * - `presence` is the state every document of the page starts in (present by default).
 * - `initScript`, if given, is added before the first navigation (the blocked-beacon case).
 */
async function loadPage(context, editor, url, t0, opts = {}) {
  const { installClock = true, presence, initScript } = opts;
  const page = await context.newPage();
  await loginAs(page, roleOf(editor), subOf(editor));
  await installPresence(page, presence);
  if (initScript) await page.addInitScript(initScript);
  if (installClock) await page.clock.install({ time: t0 });
  const tracker = trackTickPosts(page);
  const answered = page.waitForResponse(isSessionPost);
  await page.goto(url);
  const answer = await (await answered).json();
  return { page, tracker, answer };
}

/** The client's local-storage entry for `sessionId` (`{seq, startMs, ended}`), or null. */
const entryOf = (page, sessionId) =>
  page.evaluate(
    (id) => JSON.parse(localStorage.getItem(`research-ticks:${id}`) || 'null'),
    sessionId
  );

/**
 * A loaded page whose session the client has begun: the answer is a capture answer and the client holds its id.
 * Resolves to the page's view, `{page, tracker, answer, sessionId, startMs}`, `startMs` being the client's own
 * Date.now() at begin (its local-storage entry), the instant its tick interval is anchored on.
 */
async function begun({ page, tracker, answer }) {
  expect(answer, 'the session answer for a consenting editor').toMatchObject({
    capture: true,
    tickMs: TICK_MS,
  });
  expect(typeof answer.idleCapMs).toBe('number');
  await expect.poll(() => page.evaluate(() => ActivityTicks.sessionId())).toBe(answer.sessionId);
  const entry = await entryOf(page, answer.sessionId);
  expect(
    typeof (entry && entry.startMs),
    "the client's local-storage entry holds the session's begin"
  ).toBe('number');
  return { page, tracker, answer, sessionId: answer.sessionId, startMs: entry.startMs };
}

/**
 * Open `url` for a consenting editor and pause the clock once the session has begun. Resolves to the timeline:
 * `elapsed` is the page time since the session's begin, advanced only by advanceTo; `offset` is 0 (the timeline's
 * origin is this page's begin). `opts` as for loadPage, and `other`: the context's page that is already ticking, if
 * there is one.
 *
 * The pause is a jump, and a jump that crosses a due timer fires it once, at the jump's end, and re-anchors its
 * interval there. A tick of `other` inside the jump would so move all its later ticks off boundaryFrom's grid, and a
 * flush at one of its boundaries would wait for a POST that is not coming (measured 2026-12-22, when `other` had begun
 * 3 to 5 s before this page). The clock then runs on past that tick first, and is paused after it.
 */
async function openPage(context, editor, url, t0, opts = {}) {
  const { other, ...loadOpts } = opts;
  const view = await begun(await loadPage(context, editor, url, t0, loadOpts));
  const pageNow = () => view.page.evaluate(() => Date.now());
  let wallNow = await pageNow();
  let pauseAt = view.startMs + PAUSE_AFTER_BEGIN_MS;
  if (other) {
    // The first tick of `other` that may not have fired yet: one due just before now counts as not fired.
    const ticksGone = Math.floor((wallNow - PAUSE_MARGIN_MS - other.startMs) / TICK_MS);
    const due = other.startMs + (Math.max(0, ticksGone) + 1) * TICK_MS;
    if (due < pauseAt) {
      await view.page.waitForTimeout(Math.max(0, due + PAUSE_MARGIN_MS - wallNow)); // real time: the clock is running
      wallNow = await pageNow();
      pauseAt = Math.max(pauseAt, wallNow + 2 * PAUSE_MARGIN_MS);
    }
  }
  // Harness preconditions: the pause must land after now and before the first tick.
  expect(
    wallNow,
    'harness: the clock must be paused before PAUSE_AFTER_BEGIN_MS has passed'
  ).toBeLessThan(pauseAt - PAUSE_MARGIN_MS);
  expect(pauseAt, "harness: the pause must land before the page's first tick").toBeLessThan(
    view.startMs + TICK_MS
  );
  await view.page.clock.pauseAt(pauseAt);
  await expect(view.page.locator(LINE)).toBeVisible();
  return { ...view, offset: 0, elapsed: pauseAt - view.startMs };
}

/**
 * Another page of a timeline's context, already begun: its `offset` is its begin on the timeline (its startMs less
 * the timeline page's), so its k-th tick boundary is at offset + k × TICK_MS.
 */
const onTimeline = (tl, view) => ({ ...view, offset: view.startMs - tl.startMs });

/** The first tick boundary of page `p` at or after `t` (ms on the timeline). */
const boundaryFrom = (p, t) =>
  p.offset + Math.max(1, Math.ceil((t - p.offset) / TICK_MS)) * TICK_MS;

/** Open a pane in the segment editor and put the keyboard in its textarea (the click is activity too). */
async function openPane(tl) {
  const rows = tl.page.locator('#segments-body tr:has(.btn-edit)');
  await expect(rows.first()).toBeVisible({ timeout: 15000 });
  const row = rows.nth(Math.floor((await rows.count()) / 2));
  await pressInRow(row.locator('.btn-edit').first());
  const textarea = row.locator('.edit-panel.active textarea');
  await expect(textarea).toBeVisible();
  await textarea.focus();
}

/** Move page time forward to `t` (ms since the session's begin). */
async function advanceTo(tl, t) {
  if (t < tl.elapsed) throw new Error(`harness: cannot move back from ${tl.elapsed} to ${t}`);
  if (t > tl.elapsed) await tl.page.clock.runFor(t - tl.elapsed);
  tl.elapsed = t;
}

/** At each of `times` (ms since the begin, ascending), one trusted key: `x` in a pane, Shift elsewhere. */
async function keysAt(tl, times, key) {
  await keysOn(tl, tl, times, key);
}

/** keysAt for page `p` of the timeline's context: the timeline's clock moves, the key goes to `p`. */
async function keysOn(tl, p, times, key) {
  for (const t of times) {
    await advanceTo(tl, t);
    if (key === 'type') await p.page.keyboard.type('x');
    else await p.page.keyboard.press(key);
  }
}

/** A session's local-storage entry as the context holds it, readable after its page has gone. */
async function entryInContext(context, sessionId) {
  const state = await context.storageState();
  const origin = state.origins.find((o) => o.origin === BASE_URL);
  const item = origin && origin.localStorage.find((x) => x.name === `research-ticks:${sessionId}`);
  return item ? JSON.parse(item.value) : null;
}

/** Whole numbers 1..n, a session's seqs with no gap. */
const seqsTo = (n) => Array.from({ length: n }, (_, i) => i + 1);

/**
 * Cross the tick boundary `t` with nothing in flight, so its POST carries the whole queue, and wait for its 204.
 * Every record here is one tick, so the boundary's tick is seq t / TICK_MS.
 */
async function flushAt(tl, t) {
  if (t % TICK_MS !== 0) throw new Error(`harness: ${t} is not a tick boundary`);
  await advanceTo(tl, t - 1);
  await expect.poll(() => tl.tracker.inFlight, { timeout: 10000 }).toBe(0);
  await tl.page.waitForTimeout(100); // real time, for the page to run the last POST's answer
  const posted = tl.page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().endsWith('/api/research/ticks')
  );
  await advanceTo(tl, t);
  const response = await posted;
  expect(response.status(), 'only a 204 acknowledges a ticks POST').toBe(204);
  const seqs = (response.request().postDataJSON().ticks || []).map((r) => r.seq);
  expect(seqs, "harness: the flush's batch carries the boundary's tick").toContain(t / TICK_MS);
  await expect.poll(() => tl.tracker.inFlight, { timeout: 10000 }).toBe(0);
}

/** The highest seq the client has issued for page `p`'s session (its local-storage entry). */
async function issuedSeq(p) {
  const entry = await entryOf(p.page, p.sessionId);
  return entry ? entry.seq : null;
}

/**
 * flushAt for a page whose records are not all whole ticks (a partial tick at an away or a dialog shifts the seq),
 * or whose boundaries are not the timeline's (`p`, another page of the context; default the timeline's own page).
 * Crosses `p`'s tick boundary `t` with nothing of `p`'s in flight and waits for that POST's 204. The batch must carry
 * the newest record the client has issued, or the harness, not PR 2, failed: this checks the transport is flushed,
 * and says nothing about what the records hold, which each case asserts from the rows.
 */
async function flushPage(tl, t, p = tl) {
  if ((t - p.offset) % TICK_MS !== 0) throw new Error(`harness: ${t} is not a tick boundary`);
  await advanceTo(tl, t - 1);
  await expect.poll(() => p.tracker.inFlight, { timeout: 10000 }).toBe(0);
  await tl.page.waitForTimeout(100); // real time, for the page to run the last POST's answer
  const posted = p.page.waitForResponse(isTicksPost);
  await advanceTo(tl, t);
  const response = await posted;
  expect(response.status(), 'only a 204 acknowledges a ticks POST').toBe(204);
  const seqs = (response.request().postDataJSON().ticks || []).map((r) => r.seq);
  expect(Math.max(...seqs), "harness: the flush's batch carries the client's newest record").toBe(
    await issuedSeq(p)
  );
  await expect.poll(() => p.tracker.inFlight, { timeout: 10000 }).toBe(0);
}

/** Run one read-only query on the throwaway research file (synthetic data). */
function researchQuery(sql, ...params) {
  const db = new Database(CAL.researchDb, { readonly: true, fileMustExist: true });
  try {
    return db
      .prepare(sql)
      .all(...params)
      .map((row) =>
        Object.fromEntries(
          Object.entries(row).map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v])
        )
      );
  } finally {
    db.close();
  }
}

/** The seqs the research file holds for a session, ascending. */
const storedSeqs = (sessionId) =>
  researchQuery('SELECT seq FROM research_ticks WHERE session_id = ? ORDER BY seq', sessionId).map(
    (r) => r.seq
  );

/** The session's end rows' final_seq values (at most one, once inserted). */
const storedEnds = (sessionId) =>
  researchQuery(
    'SELECT final_seq AS finalSeq FROM research_session_ends WHERE session_id = ?',
    sessionId
  ).map((r) => r.finalSeq);

/** Wait until the research file holds every record the client has issued for page `p`'s session. */
async function settled(p) {
  const issued = await issuedSeq(p);
  await expect
    .poll(() => Math.max(0, ...storedSeqs(p.sessionId)), {
      message: 'harness: every issued record reached the research file',
      timeout: 10000,
    })
    .toBe(issued);
}

/**
 * Read the throwaway research file (synthetic data; read-only) and analyse one editor's sessions. `overrides`
 * replaces analysis parameters for one case (the modal case's threshold). Resolves to the named session's result
 * and records, and every session of the editor (`all`, each with its records).
 */
async function analyse(sessionId, idleCapMs, overrides = {}) {
  const db = new Database(CAL.researchDb, { readonly: true, fileMustExist: true });
  let rows;
  try {
    rows = readCalibrationRows(db);
  } finally {
    db.close();
  }
  const own = rows.sessions.find((s) => s.sessionId === sessionId);
  expect(own, `the research file holds session ${sessionId}`).toBeTruthy();
  const sessions = rows.sessions.filter((s) => s.editorKey === own.editorKey);
  const records = rows.records.filter((r) => r.editorKey === own.editorKey);
  const result = computeActiveTime(sessions, records, { ...PARAMS, idleCapMs, ...overrides });
  const session = result.sessions.find((s) => s.sessionId === sessionId);
  // The real client sends idleMs on every tick (P15 item 22, §C272): a tick without one would be a client defect, and
  // the analysis would count none of its time.
  for (const s of result.sessions) {
    expect(s.flags.idleUnknownTicks, `ticks without idleMs in session ${s.sessionId}`).toBe(0);
  }
  await test.info().attach(`rows for ${sessionId}`, {
    contentType: 'application/json',
    body: JSON.stringify({ sessions, records, result }, null, 1),
  });
  const recordsOf = (id) => records.filter((r) => r.sessionId === id).sort((a, b) => a.seq - b.seq);
  const all = new Map(
    result.sessions.map((s) => [
      s.sessionId,
      { ...s, issuedMs: sessions.find((x) => x.sessionId === s.sessionId).issuedMs },
    ])
  );
  return { session, records: recordsOf(sessionId), all, recordsOf };
}

/**
 * Harness check, run before any value: no session of this editor overlaps another. A rerun of a case on the same
 * server puts the editor's second session on the same page time (see the header); this names that cause.
 */
function expectNoOverlap(session) {
  expect(
    session.flags.overlapMs,
    'harness: no other session of this editor overlaps (a rerun on this server?)'
  ).toBe(0);
}

/** The id of the editor's consent interval (its starting `consented` row, the throwaway sessions.db), or null. */
function liveIntervalOf(editor) {
  const sdb = new Database(CAL.sessionsDb, { readonly: true, fileMustExist: true });
  try {
    const row = sdb
      .prepare(
        `SELECT c.interval_id AS intervalId
           FROM research_consent c JOIN users u ON u.id = c.user_id
          WHERE u.provider_id = ? AND c.decision = 'consented' AND c.interval_id = c.id`
      )
      .get(String(editor.providerId));
    return row ? Number(row.intervalId) : null;
  } finally {
    sdb.close();
  }
}

/** Record a case's computed figures in the test's annotations (read from a JSON report). */
function note(name, figures) {
  test
    .info()
    .annotations.push({ type: 'calibration', description: JSON.stringify({ name, ...figures }) });
}

/** A fresh browser context on the calibration server. */
const newContext = (browser) => browser.newContext({ baseURL: BASE_URL });

/** An active stretch: a key every 2 s from the pause to the last key, flushed at `ticks` ticks. */
async function activeStretch(tl, ticks, { onTick } = {}) {
  const end = ticks * TICK_MS;
  for (let k = 1; k < ticks; k += 1) {
    await keysAt(tl, everyFrom(tl.elapsed, k * TICK_MS, KEY_EVERY_MS), 'type');
    await advanceTo(tl, k * TICK_MS);
    if (onTick) await onTick(k);
  }
  await keysAt(tl, everyFrom(tl.elapsed, end - KEY_EVERY_MS / 2, KEY_EVERY_MS), 'type');
  await flushAt(tl, end);
}

test.describe('B1 calibration: the real tick chain against known truths (design §8.4)', () => {
  test.beforeAll(async ({ playwright }) => {
    // Each case's editor consents through the real route, which also mints its key (call 12); the decliner declines.
    for (const [name, editor] of Object.entries(CALIBRATION_EDITORS)) {
      const api = await playwright.request.newContext({
        baseURL: BASE_URL,
        extraHTTPHeaders: {
          Authorization: `Bearer ${getTestToken(roleOf(editor), subOf(editor))}`,
        },
      });
      try {
        const decision = name === 'decliner' ? 'declined' : 'consented';
        const res = await api.post('/api/research/consent', {
          data: { decision, textVersion: CALIBRATION_TEXT.version },
        });
        expect(res.status(), `consent for ${name}`).toBe(200);
        expect((await res.json()).state).toBe(decision);
      } finally {
        await api.dispose();
      }
    }
  });

  test('active_stretch_counts_n_ticks', async ({ browser }) => {
    // All real. Truth: typing every 2 s for 12 ticks, flushed at the 12th: `editing` active 12 × 5 s.
    const TICKS = 12;
    const TRUTH_MS = TICKS * TICK_MS;
    const context = await newContext(browser);
    try {
      const tl = await openPage(
        context,
        CALIBRATION_EDITORS.active,
        unitUrl(HELD_CHAPTER, HELD_MODULE),
        T0
      );
      await openPane(tl);
      await activeStretch(tl, TICKS);
      const { session } = await analyse(tl.sessionId, tl.answer.idleCapMs);
      note('active_stretch_counts_n_ticks', {
        truthMs: TRUTH_MS,
        editingActiveMs: session.byMode.editing?.activeMs,
        clockAnomalies: session.flags.clockAnomalies,
        lossShare: session.loss.share,
      });
      expectNoOverlap(session);
      expect(Object.keys(session.byMode)).toEqual(['editing']);
      expectWithinOneTick(session.byMode.editing.activeMs, TRUTH_MS, 'editing active time');
      expect(session.flags.clockAnomalies).toBe(0);
      expect(session.loss.share).toBe(0);
    } finally {
      await context.close();
    }
  });

  test('idle_stretch_counts_only_within_threshold', async ({ browser }) => {
    // All real. Typing every 2 s for 15 s, then 120 s with no activity. Truth: (last keystroke − the first tick's
    // start) + the idle threshold. The first tick starts at the session's begin, the timeline's origin.
    const TYPING_MS = 15000;
    const QUIET_MS = 120000;
    const KEYS = everyFrom(PAUSE_AFTER_BEGIN_MS, TYPING_MS, KEY_EVERY_MS).filter(
      (t) => t < TYPING_MS
    );
    const LAST_KEY_MS = KEYS[KEYS.length - 1];
    const FIRST_TICK_START_MS = 0; // the first tick runs from the begin (its durMs counts from there)
    const TRUTH_MS = LAST_KEY_MS - FIRST_TICK_START_MS + PARAMS.idleThresholdMs;
    const context = await newContext(browser);
    try {
      const tl = await openPage(
        context,
        CALIBRATION_EDITORS.idle,
        unitUrl(HELD_CHAPTER, HELD_MODULE),
        T0
      );
      await openPane(tl);
      await keysAt(tl, KEYS, 'type');
      const end = TYPING_MS + QUIET_MS; // a tick boundary
      for (let t = Math.ceil(tl.elapsed / TICK_MS) * TICK_MS; t < end; t += TICK_MS) {
        await advanceTo(tl, t);
      }
      await flushAt(tl, end);
      const { session } = await analyse(tl.sessionId, tl.answer.idleCapMs);
      note('idle_stretch_counts_only_within_threshold', {
        truthMs: TRUTH_MS,
        lastKeyMs: LAST_KEY_MS,
        activeMs: session.totals.activeMs,
        clockAnomalies: session.flags.clockAnomalies,
        lossShare: session.loss.share,
      });
      expectNoOverlap(session);
      expectWithinOneTick(session.totals.activeMs, TRUTH_MS, 'active time');
      expect(session.flags.clockAnomalies).toBe(0);
      // A lost tick 9 (the one carrying the threshold's last 4000 ms) computes 40000, inside the bound: loss says so.
      expect(session.loss.share, 'every tick the session issued arrived').toBe(0);
    } finally {
      await context.close();
    }
  });

  test('system_clock_jump_changes_nothing_but_one_flag', async ({ browser }) => {
    // All real: Date.now() moves +1 h after the 6th of 12 ticks (setSystemTime moves the wall clock only). Truth:
    // the active stretch's 12 × 5 s, unchanged, and exactly one clock anomaly.
    const TICKS = 12;
    const JUMP_AFTER_TICK = 6;
    const TRUTH_MS = TICKS * TICK_MS;
    const context = await newContext(browser);
    try {
      const tl = await openPage(
        context,
        CALIBRATION_EDITORS.clockJump,
        unitUrl(HELD_CHAPTER, HELD_MODULE),
        T0
      );
      await openPane(tl);
      await activeStretch(tl, TICKS, {
        onTick: async (k) => {
          if (k !== JUMP_AFTER_TICK) return;
          const wallNow = await tl.page.evaluate(() => Date.now());
          await tl.page.clock.setSystemTime(wallNow + HOUR_MS);
        },
      });
      const { session } = await analyse(tl.sessionId, tl.answer.idleCapMs);
      note('system_clock_jump_changes_nothing_but_one_flag', {
        truthMs: TRUTH_MS,
        activeMs: session.totals.activeMs,
        clockAnomalies: session.flags.clockAnomalies,
        lossShare: session.loss.share,
      });
      expectNoOverlap(session);
      expectWithinOneTick(session.totals.activeMs, TRUTH_MS, 'active time');
      expect(session.flags.clockAnomalies).toBe(1);
      expect(session.loss.share, 'every tick the session issued arrived').toBe(0);
    } finally {
      await context.close();
    }
  });

  test('each_mode_is_stamped_and_counted', async ({ browser }) => {
    // All real. Four active ticks on each page, flushed at the 4th. Truth: each mode's active time 4 × 5 s.
    // The holder opens two pages; they get page times an hour apart, as two visits in a row would, because overlap is
    // netted per editor on the wall clock and two visits of one editor at the same page time would overlap.
    const TICKS = 4;
    const END_MS = TICKS * TICK_MS;
    const TRUTH_MS = TICKS * TICK_MS;
    const visits = [
      {
        mode: 'editing',
        editor: CALIBRATION_EDITORS.modeHolder,
        url: unitUrl(HELD_CHAPTER, HELD_MODULE),
        t0: T0,
      },
      {
        mode: 'review',
        editor: CALIBRATION_EDITORS.modeReviewer,
        url: unitUrl(HELD_CHAPTER, HELD_MODULE),
        t0: T0,
      },
      {
        mode: 'unassigned',
        editor: CALIBRATION_EDITORS.modeHolder,
        url: unitUrl(UNHELD_CHAPTER, UNHELD_MODULE),
        t0: T0 + HOUR_MS,
      },
      {
        mode: 'term-decision',
        editor: CALIBRATION_EDITORS.modeGlossary,
        url: GLOSSARY_URL,
        t0: T0,
      },
    ];
    const figures = {};
    for (const visit of visits) {
      const context = await newContext(browser);
      try {
        const tl = await openPage(context, visit.editor, visit.url, visit.t0);
        const glossary = visit.url === GLOSSARY_URL;
        // In a chapter the editor does not hold (review: another editor holds it; unassigned: nobody does), the unit
        // is for reading only to an editor who is not the book's head editor (§C307 A1): no pane opens, so the
        // editor's activity there is keys outside a box, as on the glossary page. The mode is stamped from the
        // chapter's holders, not from what the editor does.
        const reading = glossary || visit.mode === 'review' || visit.mode === 'unassigned';
        if (!reading) await openPane(tl);
        const key = reading ? 'Shift' : 'type';
        for (let k = 1; k < TICKS; k += 1) {
          await keysAt(tl, everyFrom(tl.elapsed, k * TICK_MS, KEY_EVERY_MS), key);
          await advanceTo(tl, k * TICK_MS);
        }
        await keysAt(tl, everyFrom(tl.elapsed, END_MS - KEY_EVERY_MS / 2, KEY_EVERY_MS), key);
        await flushAt(tl, END_MS);
        const { session, records } = await analyse(tl.sessionId, tl.answer.idleCapMs);
        figures[visit.mode] = {
          modes: Object.keys(session.byMode),
          activeMs: session.byMode[visit.mode]?.activeMs,
          clockAnomalies: session.flags.clockAnomalies,
          overlapMs: session.flags.overlapMs,
          acts: records.map((r) => r.acts),
        };
        expectNoOverlap(session);
        // Harness check: four ticks are within the idle threshold even with no activity at all, so the truth cannot
        // tell whether the keys registered. Every tick must have counted one (the Shift key on the glossary page
        // included); otherwise the harness, not PR 2, failed.
        expect(records.length, `harness: ${visit.mode}: the session has its ticks`).toBe(TICKS);
        for (const r of records) {
          expect(r.acts, `harness: ${visit.mode}: tick ${r.seq} counted activity`).toBeGreaterThan(
            0
          );
        }
        expect(Object.keys(session.byMode), `${visit.mode}: every record stamped so`).toEqual([
          visit.mode,
        ]);
        expectWithinOneTick(
          session.byMode[visit.mode].activeMs,
          TRUTH_MS,
          `${visit.mode} active time`
        );
        expect(session.flags.clockAnomalies).toBe(0);
      } finally {
        await context.close();
      }
    }
    note('each_mode_is_stamped_and_counted', { truthMs: TRUTH_MS, figures });
  });

  test('decliner_is_never_captured', async ({ browser }) => {
    // All real. Truth: the page shows no consent line; no session row and no tick row for the editor's key, and the
    // decliner has no key at all (declining starts no consent interval, and keys are minted per interval).
    const readIds = () => {
      const db = new Database(CAL.researchDb, { readonly: true, fileMustExist: true });
      try {
        return {
          sessions: db
            .prepare('SELECT session_id AS id FROM research_sessions ORDER BY 1')
            .all()
            .map((r) => r.id),
          ticks: db
            .prepare(
              `SELECT session_id || ':' || seq AS id FROM research_ticks ORDER BY session_id, seq`
            )
            .all()
            .map((r) => r.id),
          keyIntervals: db
            .prepare('SELECT interval_id AS id FROM editor_keys ORDER BY 1')
            .all()
            .map((r) => Number(r.id)),
        };
      } finally {
        db.close();
      }
    };
    const before = readIds();
    // Control: the instrument sees rows. Every consenting editor's key is minted at consent (beforeAll), in any case
    // order; the active-stretch case's editor's interval must be among the keys read.
    expect(
      before.keyIntervals,
      "control: the key query sees a consenting editor's interval"
    ).toContain(liveIntervalOf(CALIBRATION_EDITORS.active));
    const context = await newContext(browser);
    try {
      const { page, tracker, answer } = await loadPage(
        context,
        CALIBRATION_EDITORS.decliner,
        unitUrl(HELD_CHAPTER, HELD_MODULE),
        T0
      );
      // The page did ask (the control), and was refused.
      expect(answer).toMatchObject({ capture: false });
      await expect(page.locator('#segments-body tr').first()).toBeVisible({ timeout: 15000 });
      await page.clock.runFor(3 * TICK_MS); // three ticks' time: a capturing page would have posted by now
      expect(await page.evaluate(() => ActivityTicks.sessionId())).toBeNull();
      expect(tracker.sent).toBe(0);
      await expect(page.locator(LINE)).toHaveAttribute('hidden', '');
      await expect(page.locator(LINE)).toBeHidden();
    } finally {
      await context.close();
    }
    const after = readIds();
    expect(after.sessions, 'no session row was added').toEqual(before.sessions);
    expect(after.ticks, 'no tick row was added').toEqual(before.ticks);
    expect(after.keyIntervals, 'no key was minted').toEqual(before.keyIntervals);
    // The decliner's own consent rows (the throwaway sessions.db, synthetic): declined, with no interval, so no key.
    const sdb = new Database(CAL.sessionsDb, { readonly: true, fileMustExist: true });
    try {
      const rows = sdb
        .prepare(
          `SELECT c.decision, c.interval_id AS intervalId
             FROM research_consent c JOIN users u ON u.id = c.user_id
            WHERE u.provider_id = ?`
        )
        .all(String(CALIBRATION_EDITORS.decliner.providerId));
      expect(rows).toEqual([{ decision: 'declined', intervalId: null }]);
    } finally {
      sdb.close();
    }
  });

  // ─── The remaining cases of design §8.4's table ───────────────────────────────────────────────

  test('hidden_tab_counts_no_time_and_records_away', async ({ browser }) => {
    // Presence emulated (the tab hidden, call 9); the rest real. Typing every 2 s to 16 s; hidden from 17 s to 37 s;
    // no key until after the first tick back (40 s); typing at 41, 43, 45, 47 and 49 s; flushed at 50 s.
    // Truth: no active time while hidden, so active = 17 s before + (50 − 37) s after = 30 s; the first record after
    // the return has awayMs = the hidden length, 20 s; no record covers the hidden span; 0 clock anomalies.
    const HIDE_AT = 17000;
    const RETURN_AT = 37000;
    const END_MS = 50000;
    const KEYS_BEFORE = everyFrom(PAUSE_AFTER_BEGIN_MS, 16000, KEY_EVERY_MS);
    const KEYS_AFTER = [41000, 43000, 45000, 47000, 49000];
    const LAST_KEY_BEFORE = KEYS_BEFORE[KEYS_BEFORE.length - 1];
    // The first tick boundary after the return (40 s): the first record back ends there, before any key.
    const FIRST_TICK_BACK = Math.ceil(RETURN_AT / TICK_MS) * TICK_MS;
    const TRUTH_ACTIVE_MS = HIDE_AT + (END_MS - RETURN_AT);
    const TRUTH_AWAY_MS = RETURN_AT - HIDE_AT;
    // The partial tick the client writes as the tab is hidden: from the last tick boundary to the hide. A dropped
    // partial is 2 s short, inside the one-tick bound, and leaves no seq gap, so it is pinned by value here.
    const TRUTH_PARTIAL_MS = HIDE_AT % TICK_MS;
    const context = await newContext(browser);
    try {
      const tl = await openPage(
        context,
        CALIBRATION_EDITORS.hidden,
        unitUrl(HELD_CHAPTER, HELD_MODULE),
        T0
      );
      await openPane(tl);
      // What the page reads at each visibilitychange: a hidden document has no focus, also on the way back.
      await tl.page.evaluate(() => {
        window.__visibilitySeen = [];
        document.addEventListener('visibilitychange', () =>
          window.__visibilitySeen.push({
            state: document.visibilityState,
            focus: document.hasFocus(),
          })
        );
      });
      await keysAt(tl, KEYS_BEFORE, 'type');
      await advanceTo(tl, HIDE_AT);
      // `focused: true` on purpose: the shim must keep a hidden document unfocused whatever it is passed.
      await setPresence(tl.page, { visible: false, focused: true });
      for (let t = HIDE_AT + TICK_MS - (HIDE_AT % TICK_MS); t < RETURN_AT; t += TICK_MS) {
        await advanceTo(tl, t); // the tick timer fires while hidden
      }
      await advanceTo(tl, RETURN_AT);
      await setPresence(tl.page, { visible: true, focused: true });
      await keysAt(tl, KEYS_AFTER, 'type');
      await flushPage(tl, END_MS);
      const seen = await tl.page.evaluate(() => window.__visibilitySeen);
      const { session, records } = await analyse(tl.sessionId, tl.answer.idleCapMs);
      const hideWall = tl.startMs + HIDE_AT;
      const returnWall = tl.startMs + RETURN_AT;
      const firstBack = records.find((r) => r.wallMs > returnWall);
      const atAway = records.filter((r) => r.wallMs <= hideWall).pop();
      note('hidden_tab_counts_no_time_and_records_away', {
        truthActiveMs: TRUTH_ACTIVE_MS,
        truthAwayMs: TRUTH_AWAY_MS,
        truthPartialMs: TRUTH_PARTIAL_MS,
        activeMs: session.totals.activeMs,
        atAway: atAway ? { seq: atAway.seq, wallMs: atAway.wallMs, durMs: atAway.durMs } : null,
        lossShare: session.loss.share,
        awayMs: firstBack ? firstBack.awayMs : null,
        clockAnomalies: session.flags.clockAnomalies,
        firstBack: firstBack
          ? { atMs: firstBack.wallMs - tl.startMs, acts: firstBack.acts, idleMs: firstBack.idleMs }
          : null,
      });
      expectNoOverlap(session);
      expectWithinOneTick(session.totals.activeMs, TRUTH_ACTIVE_MS, 'active time');
      expect(atAway, 'a record ends at or before the hide').toBeTruthy();
      expect(atAway.wallMs, 'the last record before the away ends at the hide').toBe(hideWall);
      expect(atAway.durMs, 'the partial tick at the hide').toBe(TRUTH_PARTIAL_MS);
      expect(session.loss.share, 'every record the session issued arrived').toBe(0);
      const inHidden = records.filter(
        (r) => r.wallMs - r.durMs < returnWall && r.wallMs > hideWall
      );
      expect(
        inHidden.map((r) => r.seq),
        'no record covers any of the hidden span'
      ).toEqual([]);
      expect(firstBack, 'a record after the return').toBeTruthy();
      expectWithinOneTick(firstBack.awayMs, TRUTH_AWAY_MS, 'awayMs on the first record back');
      // The shim's return events are not activity (the client counts only trusted keydown, mousedown, wheel, scroll,
      // input and touchstart): the first tick back counts no act, and its idle runs from the last key before the away.
      expect(
        firstBack.wallMs - tl.startMs,
        'harness: the first record back ends at the first tick boundary after the return'
      ).toBe(FIRST_TICK_BACK);
      expect(firstBack.acts, 'the return added no act').toBe(0);
      expect(firstBack.idleMs, 'the return did not reset idleness').toBe(
        FIRST_TICK_BACK - LAST_KEY_BEFORE
      );
      expect(session.flags.clockAnomalies).toBe(0);
      // After the values, so a broken emulation shows first as wrong values, as a defect in the client would; this then
      // pins the shim's own rule.
      expect(
        seen,
        "harness: the shim keeps a hidden document unfocused, also during the return's visibilitychange"
      ).toEqual([
        { state: 'hidden', focus: false },
        { state: 'visible', focus: false },
      ]);
    } finally {
      await context.close();
    }
  });

  test('blur_back_to_same_segment_is_lookup', async ({ browser }) => {
    // Focus emulated (call 9); the rest real. The hidden case's schedule, but the page stays visible and only loses
    // focus from 17 s to 37 s, with the same pane open throughout. Truth: lookupMs = the blur's length, 20 s (under
    // lookupLimitMs, 60 s); the return is to the segment left; active time excludes the blur: 17 + 13 = 30 s.
    const BLUR_AT = 17000;
    const RETURN_AT = 37000;
    const END_MS = 50000;
    const KEYS_BEFORE = everyFrom(PAUSE_AFTER_BEGIN_MS, 16000, KEY_EVERY_MS);
    const KEYS_AFTER = [41000, 43000, 45000, 47000, 49000];
    const TRUTH_LOOKUP_MS = RETURN_AT - BLUR_AT;
    const TRUTH_ACTIVE_MS = BLUR_AT + (END_MS - RETURN_AT);
    const TRUTH_PARTIAL_MS = BLUR_AT % TICK_MS; // the partial tick at the blur (see the hidden case)
    const context = await newContext(browser);
    try {
      const tl = await openPage(
        context,
        CALIBRATION_EDITORS.blur,
        unitUrl(HELD_CHAPTER, HELD_MODULE),
        T0
      );
      await openPane(tl);
      await keysAt(tl, KEYS_BEFORE, 'type');
      await advanceTo(tl, BLUR_AT);
      await setPresence(tl.page, { visible: true, focused: false });
      for (let t = BLUR_AT + TICK_MS - (BLUR_AT % TICK_MS); t < RETURN_AT; t += TICK_MS) {
        await advanceTo(tl, t);
      }
      await advanceTo(tl, RETURN_AT);
      await setPresence(tl.page, { visible: true, focused: true });
      await keysAt(tl, KEYS_AFTER, 'type');
      await flushPage(tl, END_MS);
      const { session, records } = await analyse(tl.sessionId, tl.answer.idleCapMs);
      const firstBack = records.find((r) => r.wallMs > tl.startMs + RETURN_AT);
      const blurWall = tl.startMs + BLUR_AT;
      const atAway = records.filter((r) => r.wallMs <= blurWall).pop();
      note('blur_back_to_same_segment_is_lookup', {
        truthLookupMs: TRUTH_LOOKUP_MS,
        truthActiveMs: TRUTH_ACTIVE_MS,
        truthPartialMs: TRUTH_PARTIAL_MS,
        lookupMs: session.totals.lookupMs,
        activeMs: session.totals.activeMs,
        atAway: atAway ? { seq: atAway.seq, wallMs: atAway.wallMs, durMs: atAway.durMs } : null,
        lossShare: session.loss.share,
        sameSegment: firstBack ? firstBack.sameSegment : null,
        clockAnomalies: session.flags.clockAnomalies,
      });
      expectNoOverlap(session);
      expect(firstBack, 'a record after the return').toBeTruthy();
      expect(firstBack.sameSegment, 'the return is to the segment left').toBe(1);
      expectWithinOneTick(session.totals.lookupMs, TRUTH_LOOKUP_MS, 'lookup time');
      expectWithinOneTick(
        session.totals.activeMs,
        TRUTH_ACTIVE_MS,
        'active time (the blur excluded)'
      );
      expect(atAway, 'a record ends at or before the blur').toBeTruthy();
      expect(atAway.wallMs, 'the last record before the away ends at the blur').toBe(blurWall);
      expect(atAway.durMs, 'the partial tick at the blur').toBe(TRUTH_PARTIAL_MS);
      expect(session.loss.share, 'every record the session issued arrived').toBe(0);
      expect(session.flags.clockAnomalies).toBe(0);
    } finally {
      await context.close();
    }
  });

  test('unfocused_second_tab_sends_no_ticks', async ({ browser }) => {
    // Presence emulated (call 9): two pages of one browser on the same unit. The second opens first, visible and
    // unfocused (a window beside the first); the first is focused and typed in until 17 s, when focus moves to the
    // second, which is typed in until its flush. Truth: the second page has no record while it is unfocused, and the
    // first none after it lost focus; together they count one page's time, from the first page's begin to the second's
    // flush, with no overlap.
    const editor = CALIBRATION_EDITORS.secondTab;
    const url = unitUrl(HELD_CHAPTER, HELD_MODULE);
    const SWITCH_AT = 17000;
    // The first page's partial tick as it loses focus, on its own boundaries (its begin is the timeline's 0).
    const TRUTH_PARTIAL_MS = SWITCH_AT % TICK_MS;
    const context = await newContext(browser);
    try {
      const secondView = await begun(
        await loadPage(context, editor, url, T0, { presence: { visible: true, focused: false } })
      );
      const tl = await openPage(context, editor, url, T0, {
        installClock: false,
        other: secondView,
      });
      const second = onTimeline(tl, secondView);
      const END_MS = boundaryFrom(second, SWITCH_AT + 15000);
      const TRUTH_TOTAL_MS = END_MS; // from the first page's begin (the timeline's 0) to the second's flush
      await openPane(tl);
      await keysAt(tl, everyFrom(tl.elapsed, SWITCH_AT - 1000, KEY_EVERY_MS), 'type');
      await advanceTo(tl, SWITCH_AT);
      await setPresence(tl.page, { visible: true, focused: false });
      await setPresence(second.page, { visible: true, focused: true });
      await openPane(second);
      await keysOn(tl, second, everyFrom(SWITCH_AT, END_MS - 1000, KEY_EVERY_MS), 'type');
      await flushPage(tl, END_MS, second);
      await settled(tl); // the first page's partial tick at the switch, posted at its next tick
      const switchWall = tl.startMs + SWITCH_AT;
      const { all, recordsOf } = await analyse(tl.sessionId, tl.answer.idleCapMs);
      const first = all.get(tl.sessionId);
      const other = all.get(second.sessionId);
      const firstRecords = recordsOf(tl.sessionId);
      const secondRecords = recordsOf(second.sessionId);
      const atSwitch = firstRecords.filter((r) => r.wallMs <= switchWall).pop();
      note('unfocused_second_tab_sends_no_ticks', {
        truthTotalMs: TRUTH_TOTAL_MS,
        truthPartialMs: TRUTH_PARTIAL_MS,
        firstActiveMs: first.totals.activeMs,
        secondActiveMs: other.totals.activeMs,
        atSwitch: atSwitch
          ? { seq: atSwitch.seq, wallMs: atSwitch.wallMs, durMs: atSwitch.durMs }
          : null,
        lossShare: [first.loss.share, other.loss.share],
        secondRecords: secondRecords.length,
        overlapMs: [first.flags.overlapMs, other.flags.overlapMs],
      });
      expect(second.sessionId, 'harness: two sessions').not.toBe(tl.sessionId);
      expect(
        [first.flags.overlapMs, other.flags.overlapMs],
        'no overlap between the two pages (or a rerun on this server)'
      ).toEqual([0, 0]);
      expect(secondRecords.length, 'control: the second page ticks once focused').toBeGreaterThan(
        0
      );
      expect(
        secondRecords.filter((r) => r.wallMs - r.durMs < switchWall).map((r) => r.seq),
        'the second page has no record while unfocused'
      ).toEqual([]);
      expect(
        firstRecords.filter((r) => r.wallMs > switchWall).map((r) => r.seq),
        'the first page has no record after it lost focus'
      ).toEqual([]);
      expectWithinOneTick(
        first.totals.activeMs + other.totals.activeMs,
        TRUTH_TOTAL_MS,
        'the two pages together (one page of time)'
      );
      expect(atSwitch, 'a first-page record ends at or before the switch').toBeTruthy();
      expect(atSwitch.wallMs, "the first page's last record ends at the switch").toBe(switchWall);
      expect(atSwitch.durMs, "the first page's partial tick at the switch").toBe(TRUTH_PARTIAL_MS);
      expect(
        [first.loss.share, other.loss.share],
        'every record either page issued arrived'
      ).toEqual([0, 0]);
      expect([first.flags.clockAnomalies, other.flags.clockAnomalies]).toEqual([0, 0]);
    } finally {
      await context.close();
    }
  });

  test('two_devices_overlap_counted_once', async ({ browser }) => {
    // All real: one editor in two browser contexts (two devices), both present, as headless Chromium reports. The
    // first device types for 12 ticks; the second's clock starts 20 s later and it types for 12 ticks too. Truth,
    // from each session's begin and the schedule: the later-issued session's overlapMs = the wall-clock span both
    // covered; the earlier nets nothing; the two active times sum to the union of the two spans.
    const editor = CALIBRATION_EDITORS.twoDevices;
    const url = unitUrl(HELD_CHAPTER, HELD_MODULE);
    const TICKS = 12;
    const SPAN_MS = TICKS * TICK_MS;
    const SHIFT_MS = 20000;
    const contextA = await newContext(browser);
    const contextB = await newContext(browser);
    try {
      const tlA = await openPage(contextA, editor, url, T0);
      await openPane(tlA);
      await activeStretch(tlA, TICKS);
      const tlB = await openPage(contextB, editor, url, T0 + SHIFT_MS);
      await openPane(tlB);
      await activeStretch(tlB, TICKS);
      const shared = Math.max(
        0,
        Math.min(tlA.startMs, tlB.startMs) + SPAN_MS - Math.max(tlA.startMs, tlB.startMs)
      );
      const TRUTH_OVERLAP_MS = shared;
      const TRUTH_UNION_MS = 2 * SPAN_MS - shared;
      const { all } = await analyse(tlA.sessionId, tlA.answer.idleCapMs);
      const a = all.get(tlA.sessionId);
      const b = all.get(tlB.sessionId);
      note('two_devices_overlap_counted_once', {
        truthOverlapMs: TRUTH_OVERLAP_MS,
        truthUnionMs: TRUTH_UNION_MS,
        overlapMs: [a.flags.overlapMs, b.flags.overlapMs],
        activeMs: [a.totals.activeMs, b.totals.activeMs],
        byMode: [a.byMode, b.byMode],
        spanMs: SPAN_MS,
        clockAnomalies: [a.flags.clockAnomalies, b.flags.clockAnomalies],
      });
      expect(shared, 'harness: the two spans overlap in part').toBeGreaterThan(0);
      expect(shared, 'harness: the two spans overlap in part').toBeLessThan(SPAN_MS);
      expect(b.issuedMs, 'harness: the second device was issued its session later').toBeGreaterThan(
        a.issuedMs
      );
      expect(
        a.flags.overlapMs,
        'the earlier-issued session nets nothing (or a rerun on this server)'
      ).toBe(0);
      expectWithinOneTick(
        b.flags.overlapMs,
        TRUTH_OVERLAP_MS,
        'overlap of the later-issued session'
      );
      expectWithinOneTick(
        a.totals.activeMs + b.totals.activeMs,
        TRUTH_UNION_MS,
        'summed active time (the union)'
      );
      // Each device on its own, in its mode (§C272): both pages edit, so every record is stamped `editing`, and the
      // overlap comes off the later session's editing time. Each figure is compared with its own truth, so the
      // one-tick tolerance does not add up across them.
      expect(
        [Object.keys(a.byMode), Object.keys(b.byMode)],
        'both devices stamped editing only'
      ).toEqual([['editing'], ['editing']]);
      expectWithinOneTick(
        a.byMode.editing.activeMs,
        SPAN_MS,
        'the earlier device: its own span, nothing netted'
      );
      expectWithinOneTick(
        b.byMode.editing.activeMs + b.flags.overlapMs,
        SPAN_MS,
        'the later device: its own span before the overlap came off its editing time'
      );
      expect([a.flags.clockAnomalies, b.flags.clockAnomalies]).toEqual([0, 0]);
    } finally {
      await contextA.close();
      await contextB.close();
    }
  });

  test('propagation_modal_counts_up_to_threshold', async ({ browser }) => {
    // A real propagation confirm() from the pane's button, held open 4 s of real time and dismissed (accepting would
    // write edits into other units); the clock runs freely while it is open (call 15: a dialog blocks the page, so its
    // clock cannot be advanced then). The pane is opened and not typed in, so the button saves nothing first.
    // Truth: one modal record, mode propagation, durMs 4000 ± 1000. Analysed with idleThresholdMs 2000, this case
    // only, so the cap shows inside the test's timeout: modalActiveMs 2000, and recordedMs the sum of every record's
    // whole duration, the modal's included; 0 clock anomalies.
    const HOLD_MS = 4000;
    const HOLD_TOLERANCE_MS = 1000;
    const THRESHOLD_MS = 2000;
    // Three eligible occurrences for this editor in its own chapter (measured 2026-11-30; checked below).
    const SEGMENT = 'm68664:abstract:auto-2';
    const context = await newContext(browser);
    try {
      const tl = await openPage(
        context,
        CALIBRATION_EDITORS.propagation,
        unitUrl(HELD_CHAPTER, HELD_MODULE),
        T0
      );
      const preview = await tl.page.request.get(
        `/api/segment-editor/${CALIBRATION_BOOK}/${HELD_CHAPTER}/${HELD_MODULE}/propagation-preview?segmentId=${encodeURIComponent(SEGMENT)}`
      );
      expect(preview.ok()).toBe(true);
      expect(
        (await preview.json()).eligible.length,
        'harness: the preview offers occurrences, so the button asks'
      ).toBeGreaterThan(0);
      const row = tl.page.locator(`#segments-body tr[data-segment-id="${SEGMENT}"]`);
      await pressInRow(row.locator('.btn-edit').first());
      await expect(row.locator('.edit-panel.active textarea')).toBeVisible();
      await advanceTo(tl, TICK_MS + 100); // the first tick has fired, so the dialog can fit before the second
      let dialogType = null;
      const dismissed = new Promise((resolve) => {
        tl.page.once('dialog', async (dialog) => {
          dialogType = dialog.type();
          await new Promise((r) => setTimeout(r, HOLD_MS)); // real time
          await dialog.dismiss();
          resolve(undefined);
        });
      });
      // The tick after the dialog posts the modal record (enqueued as the dialog returns, after the partial tick at
      // its start), on the interval's own grid while the clock runs.
      const modalPosted = tl.page.waitForResponse(
        (r) =>
          isTicksPost(r) &&
          ((r.request().postDataJSON() || {}).ticks || []).some((x) => x.kind === 'modal')
      );
      await openMore(row); // §C307 B4: with the clock still paused, so opening it takes none of the timed stretch
      await tl.page.clock.resume();
      await row.locator('.btn-propagate').click();
      await dismissed;
      const dismissedAt = (await tl.page.evaluate(() => Date.now())) - tl.startMs;
      const response = await modalPosted;
      expect(response.status(), 'only a 204 acknowledges a ticks POST').toBe(204);
      // Pause again, short of the next tick. A jump that crosses a due timer fires it once, at the jump's end, and
      // re-anchors the interval there (measured 2026-11-30: a jump from 9.5 s to 11 s fired the 10 s tick at 11 s).
      const now = (await tl.page.evaluate(() => Date.now())) - tl.startMs;
      const pauseAt = now + PAUSE_MARGIN_MS;
      expect(
        (Math.floor(now / TICK_MS) + 1) * TICK_MS,
        'harness: no tick falls inside the jump to the pause'
      ).toBeGreaterThan(pauseAt + PAUSE_MARGIN_MS);
      await tl.page.clock.pauseAt(tl.startMs + pauseAt);
      tl.elapsed = pauseAt;
      await settled(tl);
      const { session, records } = await analyse(tl.sessionId, tl.answer.idleCapMs, {
        idleThresholdMs: THRESHOLD_MS,
      });
      const modals = records.filter((r) => r.kind === 'modal');
      note('propagation_modal_counts_up_to_threshold', {
        holdMs: HOLD_MS,
        modals: modals.map((m) => ({ durMs: m.durMs, mode: m.mode, modal: m.modal })),
        modalActiveMs: session.byMode.propagation?.modalActiveMs,
        recordedMs: session.totals.recordedMs,
        clockAnomalies: session.flags.clockAnomalies,
      });
      expect(dialogType, 'harness: the button raised a confirm').toBe('confirm');
      expect(
        dismissedAt,
        'harness: the dialog closed within one tick of the second boundary, so the lower bound on recordedMs is tight'
      ).toBeLessThan(3 * TICK_MS);
      expectNoOverlap(session);
      expect(modals.length, 'one modal record').toBe(1);
      const [modal] = modals;
      expect(modal.modal).toBe('propagation');
      expect(modal.mode, 'stamped propagation by the server').toBe('propagation');
      expect(
        Math.abs(modal.durMs - HOLD_MS),
        `modal durMs ${modal.durMs}, held ${HOLD_MS} ± ${HOLD_TOLERANCE_MS}`
      ).toBeLessThanOrEqual(HOLD_TOLERANCE_MS);
      expect(session.byMode.propagation.modalActiveMs, 'counted up to the threshold').toBe(
        THRESHOLD_MS
      );
      // The records tile from the begin to the tick that posted the modal, which is not before the second boundary
      // (a dialog held past it, as a loaded full run does, fires the due tick on its return); the page time read
      // after the post is the ceiling. Both are observed or scheduled, not read back from the rows.
      expect(
        session.totals.recordedMs,
        'recorded: from the begin to the modal tick'
      ).toBeGreaterThanOrEqual(2 * TICK_MS);
      expect(session.totals.recordedMs, 'recorded: no more than the page time').toBeLessThanOrEqual(
        now
      );
      expect(session.loss.share, 'no tick is missing').toBe(0);
      expect(session.flags.clockAnomalies).toBe(0);
    } finally {
      await context.close();
    }
  });

  test('pagehide_beacon_arrives_whole', async ({ browser }) => {
    // All real: leaving the page mid-tick sends the queue and a final partial tick by the page's own beacon. The
    // server receives it (Playwright cannot see it: activity-ticks.spec.js's header), so the research file is read.
    // Four ticks flushed, then the page is left 2.5 s into the fifth. Truth: seqs 1–5 with no gap; an end row of 5,
    // the highest seq; the fifth record is the partial tick, 2500 ms.
    const TICKS = 4;
    const MID_MS = 2500;
    const TRUTH_SEQS = seqsTo(TICKS + 1);
    const TRUTH_FINAL_SEQ = TICKS + 1;
    const context = await newContext(browser);
    try {
      const tl = await openPage(
        context,
        CALIBRATION_EDITORS.pagehide,
        unitUrl(HELD_CHAPTER, HELD_MODULE),
        T0
      );
      for (let k = 1; k < TICKS; k += 1) await advanceTo(tl, k * TICK_MS);
      await flushAt(tl, TICKS * TICK_MS);
      await advanceTo(tl, TICKS * TICK_MS + MID_MS);
      await tl.page.goto('about:blank');
      await expect
        .poll(() => storedEnds(tl.sessionId).length, {
          message: 'the beacon reached the server',
          timeout: 10000,
        })
        .toBe(1);
      const { session, records } = await analyse(tl.sessionId, tl.answer.idleCapMs);
      const ends = storedEnds(tl.sessionId);
      note('pagehide_beacon_arrives_whole', {
        truthSeqs: TRUTH_SEQS,
        truthFinalSeq: TRUTH_FINAL_SEQ,
        seqs: records.map((r) => r.seq),
        ends,
        lastDurMs: records.length ? records[records.length - 1].durMs : null,
        loss: session.loss,
      });
      expectNoOverlap(session);
      expect(
        records.map((r) => r.seq),
        'no sequence gap'
      ).toEqual(TRUTH_SEQS);
      expect(ends, 'the end row: the highest seq').toEqual([TRUTH_FINAL_SEQ]);
      expect(records[records.length - 1].durMs, 'the partial tick the beacon carried').toBe(MID_MS);
      expect(session.loss).toMatchObject({ share: 0, endKnown: true });
    } finally {
      await context.close();
    }
  });

  test('blocked_beacon_end_arrives_with_next_session', async ({ browser }) => {
    // navigator.sendBeacon is replaced by () => false on the first page (an init script on that page only); the rest
    // is real. Two ticks flushed, then the page is left 2.5 s into the third: its partial tick (seq 3) and its end go
    // only into the refused beacon and the client's local-storage entry. A second page of the same browser then opens
    // the unit. Truth: its session request carries the old session as prevSessions with finalSeq 3; the old session's
    // end row is 3; it holds seqs 1–2, so its loss reads 1 of 3.
    const editor = CALIBRATION_EDITORS.blockedBeacon;
    const url = unitUrl(HELD_CHAPTER, HELD_MODULE);
    const TRUTH_FINAL_SEQ = 3;
    const TRUTH_RECEIVED = [1, 2];
    const context = await newContext(browser);
    try {
      const tl = await openPage(context, editor, url, T0, {
        initScript: () => {
          navigator.sendBeacon = () => false;
        },
      });
      expect(
        await tl.page.evaluate(() => Object.prototype.hasOwnProperty.call(navigator, 'sendBeacon')),
        "harness: this page's sendBeacon is the refusing stub"
      ).toBe(true);
      await advanceTo(tl, TICK_MS);
      await flushAt(tl, 2 * TICK_MS);
      await advanceTo(tl, 2 * TICK_MS + 2500);
      await tl.page.goto('about:blank');
      expect(
        await entryInContext(context, tl.sessionId),
        "the client's fallback: the entry marked ended at the last seq"
      ).toEqual({ seq: TRUTH_FINAL_SEQ, startMs: tl.startMs, ended: true });
      await tl.page.waitForTimeout(1500); // real time: a delivered beacon would have arrived by now
      expect(storedEnds(tl.sessionId), 'control: the refused beacon delivered no end').toEqual([]);
      expect(storedSeqs(tl.sessionId), 'control: nor the partial tick').toEqual(TRUTH_RECEIVED);
      // The next page of this browser. The context's clock is paused, and a segment editor never asks for a session
      // under a paused clock (see the header), so it is resumed: the first page has gone.
      const next = await context.newPage();
      await installPresence(next);
      await next.clock.resume();
      const asked = next.waitForRequest(
        (r) => r.method() === 'POST' && r.url().endsWith('/api/research/session')
      );
      const answered = next.waitForResponse(isSessionPost);
      await next.goto(url);
      const body = (await asked).postDataJSON();
      const answer = await (await answered).json();
      const { session, records } = await analyse(tl.sessionId, tl.answer.idleCapMs);
      const ends = storedEnds(tl.sessionId);
      note('blocked_beacon_end_arrives_with_next_session', {
        truthFinalSeq: TRUTH_FINAL_SEQ,
        prevSessions: body.prevSessions,
        ends,
        seqs: records.map((r) => r.seq),
        loss: session.loss,
      });
      expect(answer.capture, 'harness: the next page is granted a session').toBe(true);
      expectNoOverlap(session);
      expect(body.prevSessions, 'the next session request sends the old end').toContainEqual({
        sessionId: tl.sessionId,
        finalSeq: TRUTH_FINAL_SEQ,
      });
      expect(answer.ack, 'the server acknowledges it').toContain(tl.sessionId);
      expect(ends, "the old session's end row").toEqual([TRUTH_FINAL_SEQ]);
      expect(records.map((r) => r.seq)).toEqual(TRUTH_RECEIVED);
      expect(session.loss).toMatchObject({
        claimed: TRUTH_FINAL_SEQ,
        received: TRUTH_RECEIVED.length,
        endKnown: true,
      });
      expect(session.loss.share, 'the lost tail reads as loss').toBe(
        (TRUTH_FINAL_SEQ - TRUTH_RECEIVED.length) / TRUTH_FINAL_SEQ
      );
    } finally {
      await context.close();
    }
  });

  test('killed_tab_keeps_no_end_other_session_unaffected', async ({ browser }) => {
    // Two pages of one browser ticking in turn: the book glossary (opened first, unfocused) and the segment editor.
    // Presence is emulated to alternate them (call 9). The segment editor is then killed by CDP Page.crash (page.close()
    // fires pagehide: see the header), the glossary page is left normally, and a third page asks for a session.
    // Truth (call 10): each page kept its own local-storage entry, at its own seq, until the kill; the killed session's
    // end is unknown and the next session request does not carry it; the glossary session's records are whole
    // (seqs 1..n), its end row is n, and its active time is the span it had focus.
    const editor = CALIBRATION_EDITORS.killedTab;
    const SWITCH_1 = 12000;
    const context = await newContext(browser);
    try {
      const glossaryView = await begun(
        await loadPage(context, editor, GLOSSARY_URL, T0, {
          presence: { visible: true, focused: false },
        })
      );
      const tl = await openPage(context, editor, unitUrl(HELD_CHAPTER, HELD_MODULE), T0, {
        installClock: false,
        other: glossaryView,
      });
      const glossary = onTimeline(tl, glossaryView);
      // The segment editor in focus.
      await keysAt(tl, everyFrom(tl.elapsed, 2 * TICK_MS - 1000, KEY_EVERY_MS), 'Shift');
      await flushAt(tl, 2 * TICK_MS);
      await keysAt(tl, [SWITCH_1 - 1000], 'Shift');
      await advanceTo(tl, SWITCH_1);
      await setPresence(tl.page, { visible: true, focused: false });
      await setPresence(glossary.page, { visible: true, focused: true });
      // The glossary page in focus.
      const glossaryFlush = boundaryFrom(glossary, SWITCH_1 + 12000);
      await keysOn(tl, glossary, everyFrom(SWITCH_1, glossaryFlush - 1000, KEY_EVERY_MS), 'Shift');
      await flushPage(tl, glossaryFlush, glossary);
      const SWITCH_2 = glossaryFlush + 1000;
      await keysOn(tl, glossary, [SWITCH_2 - 500], 'Shift');
      await advanceTo(tl, SWITCH_2);
      await setPresence(glossary.page, { visible: true, focused: false });
      await setPresence(tl.page, { visible: true, focused: true });
      const TRUTH_GLOSSARY_ACTIVE_MS = SWITCH_2 - SWITCH_1;
      // The segment editor in focus again.
      const editorFlush = boundaryFrom(tl, SWITCH_2 + 6000);
      await keysAt(tl, everyFrom(SWITCH_2, editorFlush - 1000, KEY_EVERY_MS), 'Shift');
      await flushPage(tl, editorFlush);
      await settled(glossary); // its partial tick at the second switch, posted at its next tick
      // Until the kill, each page holds its own entry: its own session's start, not ended. Its seq is pinned
      // elsewhere, twice: flushPage and settled above already proved each entry's seq is the newest record the server
      // holds (comparing them again here repeated flushPage, §C272), and after the kill each session's rows must be
      // exactly 1..that seq.
      const editorEntry = await entryOf(tl.page, tl.sessionId);
      const glossaryEntry = await entryOf(tl.page, glossary.sessionId);
      expect(editorEntry, "the segment editor's own entry before the kill").toEqual({
        seq: expect.any(Number),
        startMs: tl.startMs,
        ended: false,
      });
      expect(glossaryEntry, "the glossary page's own entry before the kill").toEqual({
        seq: expect.any(Number),
        startMs: glossary.startMs,
        ended: false,
      });
      // The kill.
      const cdp = await context.newCDPSession(tl.page);
      const crashed = new Promise((resolve) => tl.page.once('crash', () => resolve(undefined)));
      cdp.send('Page.crash').catch(() => {}); // the renderer dies, so this never answers
      await crashed;
      expect(
        await entryInContext(context, tl.sessionId),
        'the killed page marked nothing: its entry is as it was'
      ).toEqual(editorEntry);
      // The crashed page is closed: its renderer is dead, so nothing runs, and the context's clock can be resumed
      // below only once no crashed page is left in the context.
      await tl.page.close();
      // The glossary page is left normally: its end goes by beacon.
      await glossary.page.goto('about:blank');
      await expect
        .poll(() => storedEnds(glossary.sessionId).length, {
          message: "the glossary page's beacon reached the server",
          timeout: 10000,
        })
        .toBe(1);
      // A later session request from this browser. The clock is resumed: both ticking pages have gone.
      const next = await context.newPage();
      await installPresence(next);
      await next.clock.resume();
      const asked = next.waitForRequest(
        (r) => r.method() === 'POST' && r.url().endsWith('/api/research/session')
      );
      await next.goto(GLOSSARY_URL);
      const prevIds = ((await asked).postDataJSON().prevSessions || []).map((e) => e.sessionId);
      const { session, all, recordsOf } = await analyse(glossary.sessionId, tl.answer.idleCapMs);
      const killed = all.get(tl.sessionId);
      const glossaryRecords = recordsOf(glossary.sessionId);
      const glossaryEnds = storedEnds(glossary.sessionId);
      note('killed_tab_keeps_no_end_other_session_unaffected', {
        truthGlossaryActiveMs: TRUTH_GLOSSARY_ACTIVE_MS,
        glossaryActiveMs: session.totals.activeMs,
        glossarySeqs: glossaryRecords.map((r) => r.seq),
        glossaryEnds,
        killedEndUnknown: killed.flags.endUnknown,
        killedSeqs: recordsOf(tl.sessionId).map((r) => r.seq),
        prevSessionsSent: prevIds.map((id) =>
          id === tl.sessionId ? 'killed' : id === glossary.sessionId ? 'glossary' : 'other'
        ),
      });
      expect(
        [killed.flags.overlapMs, session.flags.overlapMs],
        'no overlap: the two pages ticked in turn (or a rerun on this server)'
      ).toEqual([0, 0]);
      expect(prevIds, 'the next request carries the glossary session, ended at pagehide').toContain(
        glossary.sessionId
      );
      expect(prevIds, 'and not the killed one, which no page marked ended').not.toContain(
        tl.sessionId
      );
      expect(killed.flags.endUnknown, 'the killed session keeps no end').toBe(true);
      expect(storedEnds(tl.sessionId)).toEqual([]);
      expect(
        recordsOf(tl.sessionId).map((r) => r.seq),
        'the killed session lost only its end: its records all arrived before the kill'
      ).toEqual(seqsTo(editorEntry.seq));
      expect(
        glossaryRecords.map((r) => r.seq),
        "the glossary session's records are whole"
      ).toEqual(seqsTo(glossaryEntry.seq));
      expect(glossaryEnds, "the glossary session's end row: its highest seq").toEqual([
        glossaryEntry.seq,
      ]);
      expect(Object.keys(session.byMode)).toEqual(['term-decision']);
      expectWithinOneTick(
        session.totals.activeMs,
        TRUTH_GLOSSARY_ACTIVE_MS,
        "the glossary session's active time (the span it had focus)"
      );
      expect(session.loss).toMatchObject({ share: 0, endKnown: true });
    } finally {
      await context.close();
    }
  });

  test('outage_at_load_then_session_after_retry', async ({ browser }) => {
    // The research file is unavailable at page load, emulated by renaming it away and back (call 11): the server keeps
    // its handle, and peekHandle refuses while the path no longer names that file. The page opens a unit in a chapter
    // its editor is not assigned, so the load records no opening and no getHandle() caller runs in the window (see the
    // header). Truth: the first answer is capture: false; the page asks nothing more until its retry is due; after the
    // rename back, runFor(SESSION_RETRY_MS) brings a session request that is granted.
    const editor = CALIBRATION_EDITORS.outage;
    const away = `${CAL.researchDb}.away`;
    // A tick of the monitor while the file is away closes the handle until its next tick, a period later. The
    // server's two boot stamps bracket every tick, so the case starts only where its window can hold none.
    let boot;
    try {
      boot = JSON.parse(fs.readFileSync(CAL.bootFile, 'utf8'));
    } catch (err) {
      throw new Error(
        `harness: calibration-server.js's boot stamps cannot be read (${err.code || err.message})`
      );
    }
    const waitedMs = monitorTickWait({
      ...boot,
      nowMs: Date.now(),
      periodMs: B1_PARAMS.OUTAGE_CHECK_MS,
      windowMs: OUTAGE_WINDOW_MS,
      driftMs: MONITOR_DRIFT_MS,
    });
    if (waitedMs > 0) {
      test.setTimeout(test.info().timeout + waitedMs);
      await new Promise((resolve) => {
        setTimeout(resolve, waitedMs);
      });
    }
    const windowFrom = Date.now();
    let awayMs = null;
    const logFrom = fs.statSync(CAL.logFile).size;
    // The outage monitor logs each change of state; a line here means its real 5-minute timer ran in the window.
    const monitorLines = () =>
      fs
        .readFileSync(CAL.logFile)
        .subarray(logFrom)
        .toString('utf8')
        .split('\n')
        .filter((line) => /Research file (unavailable|available again)/.test(line));
    const MONITOR_MESSAGE =
      "harness: the outage monitor's timer overlapped the window (its line is in the server's log): it closed the " +
      'research handle, which only its next run reopens, so this run cannot speak to PR 2 (call 11)';
    let renamed = false;
    const context = await newContext(browser);
    try {
      fs.renameSync(CAL.researchDb, away);
      renamed = true;
      const loaded = await loadPage(context, editor, unitUrl(UNHELD_CHAPTER, UNHELD_MODULE), T0);
      const now = await loaded.page.evaluate(() => Date.now());
      await loaded.page.clock.pauseAt(now + 1000);
      fs.renameSync(away, CAL.researchDb);
      renamed = false;
      awayMs = Date.now() - windowFrom;
      const first = loaded.answer;
      // An early look, to stop at once; the look after the retry is the one with a positive control.
      expect(monitorLines(), MONITOR_MESSAGE).toEqual([]);
      expect(first, 'the first answer, the research file away').toEqual({
        capture: false,
        retryMs: B1_PARAMS.SESSION_RETRY_MS,
      });
      expect(loaded.tracker.sessionAsks, 'one session request so far').toBe(1);
      await loaded.page.clock.runFor(first.retryMs - TICK_MS);
      expect(loaded.tracker.sessionAsks, 'no request before the retry is due').toBe(1);
      const retried = loaded.page.waitForResponse(isSessionPost);
      await loaded.page.clock.runFor(TICK_MS);
      const second = await (await retried).json();
      // Positive control for the log check below (§C272). The outage monitor and the request log write through one
      // pino logger, and its transport is one worker writing in order. So once a line logged after the window (this
      // /api/health request's) is in the file, any line the monitor logged during the window is in it too, and an
      // empty match means none was logged rather than none has arrived yet. /api/health opens its own read-only
      // connection and calls no getHandle(), so the probe leaves the case's handle as it was.
      const controlFrom = fs.statSync(CAL.logFile).size;
      await loaded.page.request.get('/api/health');
      await expect
        .poll(() => fs.readFileSync(CAL.logFile).subarray(controlFrom).toString('utf8'), {
          timeout: 10000,
        })
        .toMatch(/\/api\/health/);
      note('outage_at_load_then_session_after_retry', {
        first,
        second: { capture: second.capture },
        monitorLines: monitorLines().length,
        waitedMs,
        awayMs,
        windowMs: Date.now() - windowFrom,
      });
      expect(monitorLines(), MONITOR_MESSAGE).toEqual([]);
      expect(second, 'the retried session request is granted').toMatchObject({ capture: true });
      await expect
        .poll(() => loaded.page.evaluate(() => ActivityTicks.sessionId()))
        .toBe(second.sessionId);
      await expect(loaded.page.locator(LINE)).toBeVisible();
    } finally {
      if (renamed) fs.renameSync(away, CAL.researchDb);
      await context.close();
    }
  });

  test('withdrawal_mid_session_stops_and_deletes', async ({ browser }) => {
    // Real: the editor withdraws on the real consent page (§7.15), in a second page of the same browser, while the
    // segment editor ticks. Truth: the next ingest answers capture: false; ticking stops; the consent line is hidden;
    // no research_events, research_ticks, research_session_ends or research_sessions row remains for the editor, and
    // the editor key row itself still does: the withdrawal is two-step (G1.1+G1.2 spec §5.15, PR4 decision 14); the
    // consent page deletes the interval's rows at once and keeps the key, and research-withdrawal.js, which [USER]
    // runs, completes it with the key row last.
    // The case opens WITHDRAWAL_MODULE, a unit of HELD_CHAPTER that no other case opens. A unit opens once, at its
    // first serve to anyone, and the module-opened event is keyed on whoever opened it, so this load is that unit's
    // first serve in any case order and the control reads exactly one event under this editor's key. That makes every
    // clause able to fail on a deletion: ticks ([1, 2]), sessions ([id]) and events ([module-opened]) go from rows to
    // none. The ends clause pins only that nothing is written after the withdrawal (no end row exists before it, the
    // tab being alive), so it is not deletion evidence.
    const editor = CALIBRATION_EDITORS.withdrawal;
    const context = await newContext(browser);
    try {
      const tl = await openPage(context, editor, unitUrl(HELD_CHAPTER, WITHDRAWAL_MODULE), T0);
      await keysAt(tl, everyFrom(tl.elapsed, 2 * TICK_MS - 1000, KEY_EVERY_MS), 'Shift');
      await flushAt(tl, 2 * TICK_MS);
      // Read before the withdrawal, while the session's row still names the editor's key; never printed.
      const [{ editorKey }] = researchQuery(
        'SELECT editor_key AS editorKey FROM research_sessions WHERE session_id = ?',
        tl.sessionId
      );
      const rowsOf = () => ({
        sessions: researchQuery(
          'SELECT session_id AS id FROM research_sessions WHERE editor_key = ?',
          editorKey
        ).map((r) => r.id),
        events: researchQuery(
          'SELECT event_type AS t FROM research_events WHERE editor_key = ? ORDER BY id',
          editorKey
        ).map((r) => r.t),
        ticks: researchQuery(
          'SELECT seq FROM research_ticks WHERE editor_key = ? ORDER BY seq',
          editorKey
        ).map((r) => r.seq),
        ends: researchQuery(
          'SELECT final_seq AS f FROM research_session_ends WHERE editor_key = ?',
          editorKey
        ).map((r) => r.f),
        keyIntervals: researchQuery(
          'SELECT interval_id AS id FROM editor_keys WHERE editor_key = ?',
          editorKey
        ).map((r) => r.id),
      });
      expect(rowsOf(), "control: the editor's rows exist before the withdrawal").toEqual({
        sessions: [tl.sessionId],
        events: ['module-opened'],
        ticks: [1, 2],
        ends: [],
        keyIntervals: [liveIntervalOf(editor)],
      });
      await advanceTo(tl, 2 * TICK_MS + 2000);
      // The consent page renders with the clock paused (see the header).
      const consent = await context.newPage();
      await installPresence(consent);
      await consent.goto('/research');
      await expect(consent.locator('#research-state')).toHaveAttribute('data-state', 'consented');
      await consent.locator('#research-withdraw').click();
      const withdrew = consent.waitForResponse(
        (r) => r.request().method() === 'POST' && r.url().endsWith('/api/research/consent/withdraw')
      );
      await consent.locator('#research-confirm-yes').click();
      expect((await withdrew).status(), 'harness: the withdrawal went through').toBe(200);
      await expect(consent.locator('#research-state')).toHaveAttribute('data-state', 'withdrawn');
      // The segment editor's next ingest.
      const ingest = tl.page.waitForResponse(isTicksPost);
      await advanceTo(tl, 3 * TICK_MS);
      const response = await ingest;
      const answer = await response.json();
      await expect.poll(() => tl.tracker.inFlight, { timeout: 10000 }).toBe(0);
      const sentAtRefusal = tl.tracker.sent;
      await advanceTo(tl, 6 * TICK_MS); // three more ticks' time
      const after = rowsOf();
      note('withdrawal_mid_session_stops_and_deletes', {
        ingestStatus: response.status(),
        ingestAnswer: answer,
        ticksPostsAfterRefusal: tl.tracker.sent - sentAtRefusal,
        remaining: {
          sessions: after.sessions.length,
          ticks: after.ticks.length,
          ends: after.ends.length,
          keys: after.keyIntervals.length,
        },
      });
      expect(answer, 'the next ingest').toEqual({ capture: false });
      expect(tl.tracker.sent, 'ticking stopped: no ticks POST after the refusal').toBe(
        sentAtRefusal
      );
      expect(await tl.page.evaluate(() => ActivityTicks.sessionId())).toBeNull();
      await expect(tl.page.locator(LINE)).toHaveAttribute('hidden', '');
      await expect(tl.page.locator(LINE)).toBeHidden();
      expect(after.events, 'no research_events row remains').toEqual([]);
      expect(after.ticks, 'no research_ticks row remains').toEqual([]);
      expect(after.sessions, 'no research_sessions row remains').toEqual([]);
      expect(after.ends, 'no research_session_ends row was written after the withdrawal').toEqual(
        []
      );
      expect(after.keyIntervals, 'the editor key row stays until research-withdrawal.js').toEqual([
        liveIntervalOf(editor),
      ]);
    } finally {
      await context.close();
    }
  });

  test('research_paths_never_reach_the_server_log', async ({ page }) => {
    // All real; runs after the other cases (one worker, file order), so their research traffic is in the log. Truth:
    // no line of the server's output names /api/research/; control: it holds the line for a /api/health request made
    // now, after all research traffic. The logger writes through an async transport, so the control is awaited.
    const db = new Database(CAL.researchDb, { readonly: true, fileMustExist: true });
    try {
      const sessions = db.prepare('SELECT session_id FROM research_sessions').all();
      expect(
        sessions.length,
        'research requests reached this server during the run'
      ).toBeGreaterThan(0);
    } finally {
      db.close();
    }
    const offset = fs.statSync(CAL.logFile).size;
    await page.request.get('/api/health'); // any answer is logged, a degraded one included
    // `offset` counts bytes, and the log holds multi-byte characters, so the tail is cut from the bytes.
    await expect
      .poll(() => fs.readFileSync(CAL.logFile).subarray(offset).toString('utf8'), {
        timeout: 10000,
      })
      .toMatch(/\/api\/health/);
    const lines = fs.readFileSync(CAL.logFile, 'utf8').split('\n');
    expect(lines.filter((line) => /\/api\/research\//i.test(line))).toEqual([]);
  });
});
