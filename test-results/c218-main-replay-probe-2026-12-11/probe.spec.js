// EVIDENCE PROBE (§C218, the plan's Task 4 step 4, taken before the build): what does main do with a queued save
// when another person signs in on the same browser? Keys are read exactly as main writes them (bare saveRetryQueue /
// saveRetryParked, seg-draft:<book>/…). Two arms: cross (A queues, B reloads) and control (A queues, A reloads).
// To re-run: copy this file into server/e2e/ (its requires are relative to there) and see README.md beside it.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pickPastReservedBlock } = require('./helpers/segments');

const BOOK = '__e2e-fixture__';
const CHAPTER = '1';
const MODULE = 'm68664';
const RUN_ID = Date.now();
const A = 70000 + (RUN_ID % 10000);
const B = 71000 + (RUN_ID % 10000);
const ID_A = { username: `c218-a-${RUN_ID}`, name: 'C218 A' };
const ID_B = { username: `c218-b-${RUN_ID}`, name: 'C218 B' };
const DEEP = `/editor?book=${BOOK}&chapter=${CHAPTER}&module=${MODULE}`;
const MODULE_API = `/api/segment-editor/${BOOK}/${CHAPTER}/${MODULE}`;
const OUT = process.env.C218_PROBE_OUT || path.join(__dirname, 'zz-c218-probe-out');

/** JWT sub from a Cookie header, or null. */
function subFromCookie(cookie) {
  const m = /auth_token=([^;]+)/.exec(cookie || '');
  if (!m) return null;
  try {
    return JSON.parse(Buffer.from(m[1].split('.')[1], 'base64url').toString('utf8')).sub;
  } catch {
    return null;
  }
}

async function openUnit(page) {
  const bg = Promise.all([
    page.waitForResponse((r) => r.url().endsWith(`${MODULE_API}/terms`)),
    page.waitForResponse((r) => r.url().endsWith(`${MODULE_API}/repetitions`)),
  ]);
  await page.goto(DEEP);
  await expect(page.locator('#segments-body tr').first()).toBeVisible({ timeout: 15000 });
  await bg;
}

const storageSnapshot = (page) =>
  page.evaluate(() => {
    const out = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (/^(seg-draft|saveRetry|fig-draft|loc-draft)/.test(k)) out[k] = localStorage.getItem(k);
    }
    return out;
  });

for (const arm of ['cross', 'control']) {
  test(`main probe, ${arm}: A's failed save, then ${arm === 'cross' ? 'B' : 'A'} reloads`, async ({
    page,
  }) => {
    test.setTimeout(120000);
    const SENTINEL = `C218PROBE${arm}${RUN_ID}`;
    const second = arm === 'cross' ? { id: B, ident: ID_B } : { id: A, ident: ID_A };
    const record = {
      arm,
      runId: RUN_ID,
      userA: A,
      userSecond: second.id,
      sentinel: SENTINEL,
      requests: [],
      responses: [],
      dialogs: [],
    };
    let phase = 'A';
    let blocked = true;

    page.on('dialog', async (d) => {
      record.dialogs.push({ phase, type: d.type(), message: d.message().slice(0, 300) });
      if (d.type() === 'beforeunload') await d.accept();
      else await d.dismiss();
    });
    await page.route('**/edit', async (route) => {
      const req = route.request();
      if (req.method() !== 'POST') return route.continue();
      const body = req.postData() || '';
      let replayed = null;
      try {
        replayed = JSON.parse(body).replayed === true;
      } catch {
        /* not JSON */
      }
      const headers = await req.allHeaders();
      record.requests.push({
        phase,
        blocked,
        at: Date.now(),
        hasSentinel: body.includes(SENTINEL),
        replayed,
        cookieSub: subFromCookie(headers.cookie),
      });
      if (blocked) {
        return route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Simulated server error' }),
        });
      }
      return route.continue();
    });
    page.on('response', async (r) => {
      const req = r.request();
      if (req.method() !== 'POST' || !r.url().endsWith('/edit')) return;
      if (!(req.postData() || '').includes(SENTINEL)) return;
      let text = '';
      try {
        text = (await r.text()).slice(0, 800);
      } catch {
        text = '<unreadable>';
      }
      record.responses.push({ phase, status: r.status(), body: text, fromRoute: blocked });
    });

    // ── A opens the unit and saves under a 500 ──
    await loginAs(page, 'admin', A, ID_A);
    await openUnit(page);
    const data = await (await page.request.get(MODULE_API)).json();
    const picked = pickPastReservedBlock(
      data.segments,
      arm === 'cross' ? 'concurrent-editing' : 'editor-lifecycle',
      { suffix: ` [${SENTINEL}]` }
    );
    record.segmentId = picked.segmentId;
    const row = page.locator(`#segments-body tr[data-segment-id="${picked.segmentId}"]`);
    await row.locator('button.btn-edit').click();
    const panel = row.locator('.edit-panel.active');
    await expect(panel).toBeVisible({ timeout: 5000 });
    const ta = panel.locator('textarea');
    await ta.fill(`${await ta.inputValue()} [${SENTINEL}]`);
    await panel.locator('select').first().selectOption('readability');
    await panel.locator('button.btn-primary').click();
    await page.waitForFunction(
      (s) => (localStorage.getItem('saveRetryQueue') || '').includes(s),
      SENTINEL,
      { timeout: 10000 }
    );
    record.storageAfterAFailure = await storageSnapshot(page);

    // ── switch: the second person signs in; A's queue must still hold the item ──
    phase = 'switch';
    await loginAs(page, 'admin', second.id, second.ident);
    record.queueHeldAtSwitch = await page.evaluate(
      (s) => (localStorage.getItem('saveRetryQueue') || '').includes(s),
      SENTINEL
    );
    expect(record.queueHeldAtSwitch).toBe(true);
    record.requestsBeforeReload = record.requests.length;
    await page.reload();
    phase = 'second';
    await expect(page.locator('#segments-body tr').first()).toBeVisible({ timeout: 15000 });
    record.secondPageLoadedAt = Date.now();
    blocked = false; // from here a replay reaches the real server under whoever is signed in

    // Wait past the longest backoff (4 s) for a replay to land.
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline && !record.responses.some((r) => r.phase === 'second'))
      await page.waitForTimeout(250);
    await page.waitForTimeout(1500); // let onReplayed / onParked run

    record.storageAfter = await storageSnapshot(page);
    record.toasts = await page.locator('.toast').allTextContents();
    const ta2 = page.locator(`#textarea-${picked.segmentId.replace(/[^\w-]/g, '_')}`);
    record.sentinelInPage = await page.evaluate(
      (s) =>
        document.body.innerText.includes(s) ||
        Array.from(document.querySelectorAll('textarea')).some((t) => t.value.includes(s)),
      SENTINEL
    );
    record.textareaCountWithSentinel = await page.evaluate(
      (s) => Array.from(document.querySelectorAll('textarea')).filter((t) => t.value.includes(s)).length,
      SENTINEL
    );
    void ta2;
    const after = await (await page.request.get(MODULE_API)).json();
    record.editsOnRow = (after.edits[picked.segmentId] || []).map((e) => ({
      id: e.id,
      status: e.status,
      editor_username: e.editor_username,
      editor_id: e.editor_id,
      hasSentinel: typeof e.edited_content === 'string' && e.edited_content.includes(SENTINEL),
    }));

    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, `result-${arm}.json`), JSON.stringify(record, null, 2));
  });
}
