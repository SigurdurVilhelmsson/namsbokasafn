// @ts-check
const http = require('http');
const { test, expect } = require('@playwright/test');
const { loginAs, getTestToken } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');
const { SESSION_ID, TICK_MS, CAPTURE, REFUSAL, stubResearch } = require('./helpers/research');
const segmentValidation = require('../public/js/segment-validation');

/**
 * B1 PR 2 (spec §7.3, §7.7, §7.8; plan Task 13): the segment editor and the book glossary page tick, show the consent
 * line, and send the tick session id in the bodies of the editorial acts.
 *
 * Nothing is captured until a consent text is listed, so the E2E server cannot capture: both research routes are
 * stubbed. The session answer carries every limit the client requires (activity-ticks.js treats a capture answer
 * missing one as a refusal), and the ticks route answers 204, the only acknowledgement. Each positive check has its
 * control: a refused session leaves the line hidden, sends no ticks and adds no session id to a save.
 *
 * ⚠️ PLAYWRIGHT CANNOT SEE A BEACON SENT AS A PAGE IS LEFT. Measured 2026-11-29 on this page (Chromium, headless):
 * on a navigation away, the page's own navigator.sendBeacon was called and returned true, while page.route,
 * context.route, the context's `request` event and a CDP Network session on the page all saw nothing (the browser
 * sends a keepalive request from a document it is unloading outside the page's interception). So the pagehide test
 * runs its page through a loopback HTTP proxy in the test process, which sees the request on the wire. The Back test
 * (ActivityTicks.stop) uses the same proxy: it sees a beacon and an ordinary ticks POST alike, so it does not depend
 * on whether Playwright can see a beacon sent from a page that stays open.
 *
 * READ-ONLY: every save is a route.fulfill stub, so nothing is written. Rows used: append-safe rows nearest the
 * middle of fixture m68664, away from the rows sibling specs claim (helpers/segments.js); a stubbed save touches
 * nothing a sibling could see.
 */
const BOOK = '__e2e-fixture__';
const CHAPTER = '1';
const MODULE = 'm68664';
const MODULE_URL = `/api/segment-editor/${BOOK}/${CHAPTER}/${MODULE}`;
const GLOSSARY_BOOK = 'efnafraedi-2e';
const SESSION_ID_2 = '5e551022d0000000000000000000b24c';
const SUFFIX = ' t13-ticks';
const STUB_SAVED = { success: true, editId: 1, updated: false, termWarnings: [], qaFindings: [] };

/** The two append-safe rows with a translation nearest the module's middle (siblings claim the ends). */
async function middleRows(page) {
  const res = await page.request.get(MODULE_URL);
  expect(res.ok()).toBe(true);
  const segs = (await res.json()).segments;
  const mid = Math.floor(segs.length / 2);
  const ok = (s, i) => {
    if (i < 2 || i > segs.length - 3 || !s.hasTranslation || !s.is) return false;
    const v = segmentValidation.validateStructure(s.en, s.is, `${s.is}${SUFFIX}`);
    return !v.blocked && !v.warnings;
  };
  const picks = segs
    .map((s, i) => ({ s, i }))
    .filter(({ s, i }) => ok(s, i))
    .sort((a, b) => Math.abs(a.i - mid) - Math.abs(b.i - mid));
  expect(picks.length).toBeGreaterThanOrEqual(2);
  return [picks[0].s, picks[1].s];
}

/** Open the module; with `segment`, the page puts its keyboard cursor on that row (?segment=, jumpToSegment). */
async function openModule(page, segment = null) {
  // Both background loads re-render the table; interact only after they have.
  const background = Promise.all([
    page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/terms`)),
    page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/repetitions`)),
  ]);
  const at = segment ? `&segment=${encodeURIComponent(segment)}` : '';
  await page.goto(`/editor?book=${BOOK}&chapter=${CHAPTER}&module=${MODULE}${at}`);
  await expect(page.locator('#editor-container')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#segments-body tr').first()).toBeVisible({ timeout: 10000 });
  await background;
}

const rowOf = (page, segmentId) =>
  page.locator(`#segments-body tr[data-segment-id="${segmentId}"]`);

/** Every record the ticks route received, in arrival order. */
const records = (ticks) => ticks.flatMap((b) => (Array.isArray(b.ticks) ? b.ticks : []));

/** Open the row's pane, type, and save against a stub; resolves to the body the save sent. */
async function stubbedSave(page, seg) {
  let resolveBody;
  const posted = new Promise((r) => (resolveBody = r));
  await page.route(
    `**${MODULE_URL}/edit`,
    async (route) => {
      resolveBody(route.request().postDataJSON());
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(STUB_SAVED),
      });
    },
    { times: 1 }
  );
  const row = rowOf(page, seg.segmentId);
  await row.locator('textarea').fill(`${seg.is}${SUFFIX}`);
  await row.getByRole('button', { name: 'Vista', exact: true }).click();
  return posted;
}

/**
 * The witness for beacons: a loopback proxy that records every ticks POST it carries, beacons included, and answers
 * 204; everything else goes on to the E2E server. Resolves to `{ ticks, port, close }`, each entry of `ticks` being
 * `{ type, body }`.
 */
async function startTickProxy() {
  const ticks = [];
  const proxy = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const url = new URL(req.url);
      if (url.pathname === '/api/research/ticks') {
        ticks.push({
          type: req.headers['content-type'],
          body: JSON.parse(body.toString('utf8')),
        });
        res.statusCode = 204;
        res.end();
        return;
      }
      // The E2E server listens on the NAME localhost (config.host), so dial that name, never an address: the name
      // resolves here as it did when the server bound it. A runner whose localhost resolves to ::1 first binds the
      // server to ::1 alone, and a proxy dialling 127.0.0.1 was refused there (CI, 2026-11-30: every proxied page
      // got an empty 502 and the server never saw its requests).
      const upstream = http.request(
        {
          host: 'localhost',
          port: 3456,
          method: req.method,
          path: url.pathname + url.search,
          headers: req.headers,
        },
        (up) => {
          res.writeHead(up.statusCode || 502, up.headers);
          up.pipe(res);
        }
      );
      upstream.on('error', (err) => {
        // Say why in the test output; a bare 502 leaves the page empty and the test times out with no cause.
        process.stderr.write(
          `tick proxy: the E2E server could not be reached (${err.code || err.message})\n`
        );
        res.statusCode = 502;
        res.end();
      });
      upstream.end(body);
    });
  });
  await new Promise((resolve) => proxy.listen(0, '127.0.0.1', () => resolve(undefined)));
  const address = proxy.address();
  const port = address && typeof address === 'object' ? address.port : 0;
  const close = () => new Promise((resolve) => proxy.close(() => resolve(undefined)));
  return { ticks, port, close };
}

/**
 * A signed-in admin context whose traffic goes through the proxy on `port`. The session request is stubbed at the
 * context, before the proxy: its nth request (from 0) is answered `answerFor(n)`, and every request body is recorded
 * in `sessions`.
 */
async function proxiedContext(browser, port, answerFor) {
  const sessions = [];
  const context = await browser.newContext({
    baseURL: 'http://localhost:3456',
    proxy: { server: `http://127.0.0.1:${port}` },
  });
  await context.addCookies([
    {
      name: 'auth_token',
      value: getTestToken('admin'),
      domain: 'localhost',
      path: '/',
      httpOnly: true,
    },
  ]);
  await context.route('**/api/research/session', (route) => {
    const n = sessions.length;
    sessions.push(route.request().postDataJSON());
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(answerFor(n)),
    });
  });
  return { context, sessions };
}

test.describe('the tick client on the two pages (B1 spec §7.3, §7.7, §7.8)', () => {
  test('the segment editor shows the line, ticks with the session, and a save carries its id', async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    const { sessions, ticks } = await stubResearch(page, CAPTURE);
    const [seg, cursorSeg] = await middleRows(page);
    await openModule(page, cursorSeg.segmentId);

    await expect.poll(() => sessions.length).toBeGreaterThan(0);
    expect(sessions[0]).toMatchObject({ page: 'segment-editor', book: BOOK });

    // The line: visible, beside the save status, a link to the consent page reading UI.research.captureLine.
    const captureLine = await page.evaluate(() => UI.research.captureLine);
    expect(typeof captureLine).toBe('string');
    expect(captureLine.length).toBeGreaterThan(0);
    const line = page.locator('#research-capture-line');
    await expect(line).toBeVisible();
    await expect(line.locator('a')).toHaveAttribute('href', '/research');
    await expect(line.locator('a')).toHaveText(captureLine);

    // With no pane open, the row holding the keyboard cursor is the context (§7.3).
    await expect(rowOf(page, cursorSeg.segmentId)).toHaveClass(/kbd-cursor/);
    await expect(page.locator('#segments-body .edit-panel.active')).toHaveCount(0);
    await expect
      .poll(() => records(ticks).some((r) => r.segmentId === cursorSeg.segmentId), {
        timeout: 10000,
      })
      .toBe(true);

    // An open pane comes before the cursor: a tick names its segment, with the chapter and the module typed for the
    // server.
    await pressInRow(rowOf(page, seg.segmentId).locator('.btn-edit'));
    await expect(rowOf(page, seg.segmentId).locator('.edit-panel.active')).toBeVisible();
    await expect
      .poll(
        () => {
          const r = records(ticks);
          return r.length >= 2 && r.some((x) => x.segmentId === seg.segmentId);
        },
        { timeout: 10000 }
      )
      .toBe(true);
    const sent = records(ticks);
    for (const body of ticks) expect(body.sessionId).toBe(SESSION_ID);
    expect(sent.length).toBeGreaterThanOrEqual(2);
    const seqs = sent.map((r) => r.seq);
    for (let i = 1; i < seqs.length; i++) expect(seqs[i]).toBeGreaterThan(seqs[i - 1]);
    const inPane = sent.find((r) => r.segmentId === seg.segmentId);
    expect(inPane).toMatchObject({ kind: 'tick', chapter: Number(CHAPTER), moduleId: MODULE });

    // A save's body carries the session id (§7.7).
    const body = await stubbedSave(page, seg);
    expect(body.segmentId).toBe(seg.segmentId); // the stub caught this save
    expect(body.sessionId).toBe(SESSION_ID);
  });

  test('control: a refused session leaves the line hidden, sends no ticks, and adds no id to a save', async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    const { sessions, ticks } = await stubResearch(page, REFUSAL);
    const [seg] = await middleRows(page);
    await openModule(page);
    await expect.poll(() => sessions.length).toBeGreaterThan(0);

    await pressInRow(rowOf(page, seg.segmentId).locator('.btn-edit'));
    const body = await stubbedSave(page, seg);
    expect(body.segmentId).toBe(seg.segmentId);
    expect('sessionId' in body).toBe(false);

    // Four of the capture stub's intervals: a capturing page would have sent ticks by now.
    await page.waitForTimeout(4 * TICK_MS);
    expect(ticks).toHaveLength(0);

    // Checked only now, long after the refusal was answered: the span ships hidden, so a check made as soon as the
    // request is seen could pass before the page had read the answer. The line's container is on screen, so only
    // its own hidden attribute keeps it from view.
    await expect(page.locator('#save-status-bar')).toBeVisible();
    await expect(page.locator('#research-capture-line')).toHaveAttribute('hidden', '');
    await expect(page.locator('#research-capture-line')).toBeHidden();
  });

  test('going Back ends the session: one beacon with finalSeq, no tick after it, the line hidden; opening the unit again starts a new session (§7.2, §7.8)', async ({
    browser,
  }) => {
    const proxy = await startTickProxy();
    const ids = [SESSION_ID, SESSION_ID_2];
    const { context, sessions } = await proxiedContext(browser, proxy.port, (n) => ({
      ...CAPTURE,
      sessionId: ids[Math.min(n, ids.length - 1)],
    }));
    const of = (id) => proxy.ticks.filter((t) => t.body.sessionId === id);
    try {
      const page = await context.newPage();
      await openModule(page);
      const line = page.locator('#research-capture-line');
      await expect(line).toBeVisible();
      // Control: the unit's session ticks, and nothing has ended it yet.
      await expect.poll(() => of(SESSION_ID).length, { timeout: 10000 }).toBeGreaterThan(1);
      expect(proxy.ticks.some((t) => 'finalSeq' in t.body)).toBe(false);

      await page.locator('#btn-back').click();
      await expect(page.locator('#module-selector')).toBeVisible();
      await expect
        .poll(() => proxy.ticks.some((t) => 'finalSeq' in t.body), { timeout: 10000 })
        .toBe(true);
      const ended = proxy.ticks.filter((t) => 'finalSeq' in t.body);
      expect(ended).toHaveLength(1);
      expect(ended[0].type).toBe('application/json');
      expect(ended[0].body.sessionId).toBe(SESSION_ID);
      const finalSeq = ended[0].body.finalSeq;
      expect(Number.isInteger(finalSeq)).toBe(true);
      const seqsOf = (id) => records(of(id).map((t) => t.body)).map((r) => r.seq);
      expect(finalSeq).toBe(Math.max(...seqsOf(SESSION_ID)));

      // On the module list nothing ticks: four of the stub's intervals pass with no ticks POST at all. The span's own
      // hidden attribute is checked, because its container (#editor-container) is hidden after Back either way.
      const posts = proxy.ticks.length;
      await page.waitForTimeout(4 * TICK_MS);
      expect(proxy.ticks).toHaveLength(posts);
      expect(Math.max(...seqsOf(SESSION_ID))).toBe(finalSeq);
      await expect(line).toHaveAttribute('hidden', '');
      expect(sessions).toHaveLength(1); // and stop() asks for nothing

      // Opening the unit again asks for a new session, sending the ended one as prevSessions.
      await page.locator(`.module-card[data-module-id="${MODULE}"]`).click();
      await expect(page.locator('#editor-container')).toBeVisible({ timeout: 15000 });
      await expect.poll(() => sessions.length, { timeout: 10000 }).toBe(2);
      expect(sessions[1]).toEqual({
        page: 'segment-editor',
        book: BOOK,
        prevSessions: [{ sessionId: SESSION_ID, finalSeq }],
      });
      await expect(line).toBeVisible();
      await expect.poll(() => of(SESSION_ID_2).length, { timeout: 10000 }).toBeGreaterThan(0);
      expect(seqsOf(SESSION_ID_2)[0]).toBe(1);
      expect(of(SESSION_ID)).toHaveLength(posts); // the ended session never sent again
    } finally {
      await context.close();
      await proxy.close();
    }
  });

  test('leaving a ticking page sends its queue by beacon, carrying finalSeq (§7.3)', async ({
    browser,
  }) => {
    // The witness is the loopback proxy (startTickProxy); the session answer is stubbed at the context, before it.
    const proxy = await startTickProxy();
    const { ticks } = proxy;
    const { context } = await proxiedContext(browser, proxy.port, () => CAPTURE);
    try {
      const page = await context.newPage();
      await openModule(page);
      // Control: the proxy carries the page's ordinary ticks, and none has ended the session yet.
      await expect.poll(() => ticks.length, { timeout: 10000 }).toBeGreaterThan(0);
      expect(ticks.some((t) => 'finalSeq' in t.body)).toBe(false);

      await page.goto('/');
      await expect
        .poll(() => ticks.some((t) => 'finalSeq' in t.body), { timeout: 10000 })
        .toBe(true);
      const last = ticks.find((t) => 'finalSeq' in t.body);
      expect(last.type).toBe('application/json');
      expect(last.body.sessionId).toBe(SESSION_ID);
      expect(Number.isInteger(last.body.finalSeq)).toBe(true);
      expect(last.body.finalSeq).toBe(
        Math.max(...records(ticks.map((t) => t.body)).map((r) => r.seq))
      );
    } finally {
      await context.close();
      await proxy.close();
    }
  });

  test('the book glossary page shows the line in its footer and ticks for the selected book', async ({
    page,
  }) => {
    await loginAs(page, 'head-editor');
    const { sessions, ticks } = await stubResearch(page, CAPTURE);
    await page.goto(`/book-glossary?book=${GLOSSARY_BOOK}`);

    await expect.poll(() => sessions.length, { timeout: 10000 }).toBeGreaterThan(0);
    expect(sessions[0]).toMatchObject({ page: 'book-glossary', book: GLOSSARY_BOOK });
    const captureLine = await page.evaluate(() => UI.research.captureLine);
    const line = page.locator('footer #research-capture-line');
    await expect(line).toBeVisible();
    await expect(line.locator('a')).toHaveAttribute('href', '/research');
    await expect(line.locator('a')).toHaveText(captureLine);

    await expect.poll(() => records(ticks).length, { timeout: 10000 }).toBeGreaterThan(0);
    for (const body of ticks) expect(body.sessionId).toBe(SESSION_ID);
    expect(records(ticks)[0]).toMatchObject({
      chapter: null,
      moduleId: null,
      segmentId: null,
      occurrence: null,
    });
  });
});
