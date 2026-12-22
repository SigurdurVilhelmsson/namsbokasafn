// @ts-check
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');

/**
 * IR-18 part A, the page's notices (design two, row 1: docs/superpowers/specs/2026-12-13-pass1-messages-undo-returned-
 * rows-design.md, approved by [USER] on 2026-12-18; the amended trace's tests 1 to 8).
 *
 * The notices are the boxes saveRetry.js puts on the page (saveRetry.showToast). Before this card their frame had a
 * transform and each notice inside it was position: fixed, so every notice was squeezed to its longest word and all of
 * them lay on one spot at the bottom of the window. Now the frame lies across the top of the window, above the two-tabs
 * banner, and lets clicks through; a notice is an ordinary block of at most 640 px; the same text shown again while its
 * box is on the page restarts that box's time and adds no box; the time on screen grows with the text; and the lasting
 * error notices about saves can be closed.
 *
 * A box counts how often its text was shown (data-shown). The specs that counted boxes to prove a notice came once
 * (unit-review, confirm-row-you-are-in, localization-save-overlap, served-base-client) read that count now, since a
 * second showing of the same text no longer makes a second box.
 *
 * WHERE IT RUNS. Pass 1, the fixture book's unit m68664, opened to read. No test here writes to the server: test 4's
 * saves are answered by a stub (page.route), so none reaches the server or its MT lock hook. The person ids
 * (35000-35999) and the username are this spec's own.
 */
const UI = new Function(
  `${fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'ui-strings.js'), 'utf8')}; return UI;`
)();

const BOOK = '__e2e-fixture__';
const CHAPTER = '1';
const MODULE = 'm68664';
const UNIT_URL = `/api/segment-editor/${BOOK}/${CHAPTER}/${MODULE}`;
const RUN_ID = Date.now();
const PERSON = { id: 35000 + (RUN_ID % 1000), username: `e2e-notices-${RUN_ID}` };

// The longest notice an editor meets on Pass 1: the hint on a Fable-served unit (chemistry), 140 characters.
const HINT = UI.fableLabels.unchangedCtrlEnterHint;
const SHORT = 'Vista tókst eftir endurtilraun'; // saveRetry.js, a replay that landed
const REFUSED = 'Vistun var hafnað — textinn var geymdur og birtist aftur í bútnum.'; // saveRetry.js, park()

const frame = (page) => page.locator('#toast-container');
const notices = (page) => page.locator('#toast-container .toast');

/** Show a notice through the page's own function, as the page's code does. */
async function show(page, text, type = 'info', persistent = false) {
  await page.evaluate(
    ([t, k, p]) => {
      // @ts-ignore - the page's own global
      window.saveRetry.showToast(t, k, p);
    },
    [text, type, persistent]
  );
}

/** The editor with no unit open: the frame and the notices need nothing more. */
async function openEditor(page) {
  await loginAs(page, 'admin', PERSON.id, { username: PERSON.username });
  await page.goto('/editor');
  await page.waitForLoadState('networkidle');
}

/** The unit, opened from a deep link; waits for its two background loads, each of which draws the table again. */
async function openUnit(page) {
  await loginAs(page, 'admin', PERSON.id, { username: PERSON.username });
  const background = Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === `${UNIT_URL}/terms`),
    page.waitForResponse((r) => new URL(r.url()).pathname === `${UNIT_URL}/repetitions`),
  ]);
  await page.goto(`/editor?book=${BOOK}&chapter=${CHAPTER}&module=${MODULE}`);
  await expect(page.locator('#editor-container')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#segments-body tr[data-segment-id]').first()).toBeVisible({
    timeout: 15000,
  });
  await background;
}

/** Rows whose text is plain, so that text added at its end passes the page's own checks. */
async function plainRows(page) {
  const res = await page.request.get(UNIT_URL);
  expect(res.status()).toBe(200);
  const data = await res.json();
  return data.segments.filter(
    (/** @type {any} */ s) => s.hasTranslation && s.is && !/[[\]{}]/.test(s.en + s.is)
  );
}

const rowOf = (page, segmentId) =>
  page.locator(`#segments-body tr[data-segment-id="${segmentId}"]`);

/** The number of lines a box's text runs over: the distinct tops of its text's line boxes. */
function lineCount(locator) {
  return locator.evaluate((el) => {
    const tops = new Set();
    const range = document.createRange();
    for (const node of el.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE) continue;
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) tops.add(Math.round(r.top));
    }
    return tops.size;
  });
}

/**
 * Install the page clock before the page loads and stop it once the page has loaded, so that a notice's time passes
 * only when a test runs the clock. A clock left running would also move while a check waits and retries.
 */
async function openEditorOnPausedClock(page) {
  await page.clock.install();
  await openEditor(page);
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(now + 1000);
}

/** The rectangle the text of an element takes, without its padding: from its first line box to its last. */
function textRect(locator) {
  return locator.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const rs = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
    const x = Math.min(...rs.map((r) => r.left));
    const y = Math.min(...rs.map((r) => r.top));
    return {
      x,
      y,
      width: Math.max(...rs.map((r) => r.right)) - x,
      height: Math.max(...rs.map((r) => r.bottom)) - y,
    };
  });
}

/** Whether two rectangles share any area. */
function overlaps(a, b) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** Whether the box is painted on top at its own middle, whatever lets clicks through it. */
function paintedOnTop(locator) {
  return locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const before = el.style.pointerEvents;
    el.style.pointerEvents = 'auto'; // a box that lets clicks through is skipped by elementFromPoint
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    el.style.pointerEvents = before;
    return !!hit && el.contains(hit);
  });
}

test.describe('IR-18 part A: the notices', () => {
  // Test 1 of the amended trace.
  for (const [width, height] of [
    [1280, 720],
    [1366, 768],
    [1093, 614],
  ]) {
    test(`at ${width} px the long hint is one box, wider than 300 px, of at most two lines`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await openEditor(page);
      await show(page, HINT);
      await expect(notices(page)).toHaveText([HINT]);
      const box = await notices(page).boundingBox();
      expect(box && box.width).toBeGreaterThan(300);
      expect(await lineCount(notices(page))).toBeGreaterThanOrEqual(1);
      expect(await lineCount(notices(page))).toBeLessThanOrEqual(2);
    });
  }

  // Test 2: at the place the page scrolls a row it moves to (the top, under the title bar), at the narrowest width.
  test('the long hint covers neither the open box nor the English of its row', async ({ page }) => {
    await page.setViewportSize({ width: 1093, height: 614 });
    await openUnit(page);
    // The row with the shortest English, a few rows down: its open box then stands near its top, in the window.
    const [seg] = (await plainRows(page)).slice(3).sort((a, b) => a.en.length - b.en.length);
    const row = rowOf(page, seg.segmentId);
    await pressInRow(row.locator('.btn-edit'));
    await expect(row.locator('textarea')).toBeVisible();
    await row.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await show(page, HINT);
    await expect(notices(page)).toHaveText([HINT]);
    const notice = await notices(page).boundingBox();
    const boxRect = await row.locator('textarea').boundingBox();
    const english = await textRect(row.locator('.col-en')); // the English itself, not the cell's padding
    // Controls: the row really stands at the top of the window, where a notice could reach it, and its box is in the
    // window, so that a notice could cover it.
    expect(english.y).toBeLessThan(200);
    expect(boxRect && boxRect.y + boxRect.height).toBeLessThan(614);
    expect(overlaps(notice, boxRect)).toBe(false);
    expect(overlaps(notice, english)).toBe(false);
  });

  // Test 3.
  test('two different notices stand one under the other; the same notice twice is one box', async ({
    page,
  }) => {
    await openEditor(page);
    await show(page, HINT);
    await show(page, SHORT, 'success');
    await expect(notices(page)).toHaveText([HINT, SHORT]);
    const [a, b] = [
      await notices(page).nth(0).boundingBox(),
      await notices(page).nth(1).boundingBox(),
    ];
    expect(overlaps(a, b)).toBe(false);
    expect(b && a && b.y).toBeGreaterThanOrEqual(a.y + a.height);

    await show(page, SHORT, 'success');
    await expect(notices(page)).toHaveText([HINT, SHORT]);
    await expect(notices(page).nth(0)).toHaveAttribute('data-shown', '1');
    await expect(notices(page).nth(1)).toHaveAttribute('data-shown', '2');
  });

  // Test 4, through the page's own saves and its own retry queue: each first save meets a 5xx and waits for a replay,
  // and each replay is refused, so each row's text is kept with the same lasting notice.
  test('five rows whose saves are refused for good make one box, which says so five times', async ({
    page,
  }) => {
    await openUnit(page);
    const rows = (await plainRows(page)).slice(10, 15);
    expect(rows).toHaveLength(5);
    let firstSends = 0;
    /** @type {() => void} */
    let allSent = () => {};
    const sent = new Promise((resolve) => (allSent = () => resolve(undefined)));
    await page.route(`**${UNIT_URL}/edit`, async (route) => {
      const body = route.request().postDataJSON();
      if (body.replayed) {
        await sent; // no replay is answered before all five rows have been saved once
        return route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'STALE_BASE', message: 'stub' }),
        });
      }
      if (++firstSends === rows.length) allSent();
      return route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":"stub"}',
      });
    });
    page.on('dialog', (d) => d.accept().catch(() => {}));
    for (const seg of rows) {
      const row = rowOf(page, seg.segmentId);
      await pressInRow(row.locator('.btn-edit'));
      await row.locator('textarea').fill(`${seg.is} e2e-notices`);
      const answered = page.waitForResponse(
        (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === `${UNIT_URL}/edit`
      );
      await row.getByRole('button', { name: 'Vista', exact: true }).click();
      expect((await answered).status()).toBe(500); // queued for a replay; the box stays open, as after any 5xx
    }
    const refused = page.locator('#toast-container .toast', { hasText: REFUSED });
    await expect(refused).toHaveAttribute('data-shown', '5', { timeout: 20000 });
    await expect(refused).toHaveCount(1);
    await expect(refused).toHaveText(REFUSED);
  });

  // Test 5.
  test('with the two-tabs banner showing, a lasting notice is on top and can be closed', async ({
    page,
    context,
  }) => {
    await openUnit(page);
    const other = await context.newPage();
    await openUnit(other); // the same unit in a second tab of the same browser
    const banner = page.locator('#tab-guard-warning');
    await expect(banner).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));

    await show(page, REFUSED, 'error', true);
    const notice = notices(page);
    await expect(notice).toHaveText(REFUSED); // the close button adds no text
    // Control: the banner and the notice really lie on the same spot.
    expect(overlaps(await notice.boundingBox(), await banner.boundingBox())).toBe(true);
    expect(await paintedOnTop(notice)).toBe(true);

    const close = notice.getByRole('button', { name: UI.discussion.close, exact: true });
    await close.click({ timeout: 5000 }); // a click the banner took instead would fail here
    await expect(notices(page)).toHaveCount(0);
    await other.close();
  });

  // Test 6.
  test('a button under a notice, or under the rest of its frame, can still be clicked', async ({
    page,
  }) => {
    await openEditor(page);
    await show(page, HINT);
    const n = await notices(page).boundingBox();
    expect(n).not.toBeNull();
    await page.evaluate((r) => {
      const place = (id, left, top) => {
        const b = document.createElement('button');
        b.id = id;
        b.textContent = id;
        // Above the sticky title bar (z-index 100), which would take the click itself, and below the notices: the
        // frame (z-index 10000), and the notices as they were before IR-18 (z-index 2000), which took such a click.
        b.style.cssText = `position:fixed;left:${left}px;top:${top}px;width:40px;height:16px;z-index:1500;`;
        b.addEventListener('click', () => (b.dataset.clicked = 'yes'));
        document.body.appendChild(b);
      };
      place('under-notice', r.x + r.width / 2 - 20, r.y + r.height / 2 - 8);
      place('under-frame', 4, r.y + r.height / 2 - 8);
    }, n);
    for (const id of ['under-notice', 'under-frame']) {
      await page.locator(`#${id}`).click({ timeout: 5000 });
      await expect(page.locator(`#${id}`)).toHaveAttribute('data-clicked', 'yes');
    }
    await expect(notices(page)).toHaveText([HINT]); // control: the notice was there all along
  });

  // Test 7, on the page clock.
  test('a long notice is still there after 6 s, a short one is gone', async ({ page }) => {
    await openEditorOnPausedClock(page);
    await show(page, HINT);
    await show(page, SHORT, 'success');
    await expect(notices(page)).toHaveText([HINT, SHORT]);
    await page.clock.runFor(6000);
    await expect(notices(page)).toHaveText([HINT]);
    await page.clock.runFor(4000); // 65 ms a character: the hint's time is out by 10 s
    await expect(notices(page)).toHaveCount(0);
  });

  test('no passing notice stays longer than 12 s; a lasting one stays', async ({ page }) => {
    await openEditorOnPausedClock(page);
    const LONGEST = 'x'.repeat(400);
    await show(page, LONGEST, 'error');
    await show(page, REFUSED, 'error', true);
    await page.clock.runFor(11000);
    await expect(notices(page)).toHaveText([LONGEST, REFUSED]);
    await page.clock.runFor(2000);
    await expect(notices(page)).toHaveText([REFUSED]);
  });

  test('the same notice again starts its time again', async ({ page }) => {
    await openEditorOnPausedClock(page);
    await show(page, SHORT, 'success');
    await page.clock.runFor(4000);
    await show(page, SHORT, 'success');
    await page.clock.runFor(4000); // 8 s after the first showing, 4 s after the second
    await expect(notices(page)).toHaveText([SHORT]);
    await expect(notices(page)).toHaveAttribute('data-shown', '2');
    await page.clock.runFor(2000);
    await expect(notices(page)).toHaveCount(0);
  });

  test('only a lasting notice has a close button', async ({ page }) => {
    await openEditor(page);
    await show(page, SHORT, 'success');
    await show(page, REFUSED, 'error', true);
    await expect(notices(page)).toHaveText([SHORT, REFUSED]);
    await expect(notices(page).nth(0).locator('button')).toHaveCount(0);
    await expect(
      notices(page).nth(1).getByRole('button', { name: UI.discussion.close, exact: true })
    ).toHaveCount(1);
  });

  // Test 8, on both pages that load saveRetry.js.
  for (const url of ['/editor', '/localization']) {
    test(`on ${url} the frame is on the page before the first notice, as a status region`, async ({
      page,
    }) => {
      await loginAs(page, 'admin', PERSON.id, { username: PERSON.username });
      await page.goto(url);
      await page.waitForLoadState('networkidle');
      await expect(frame(page)).toHaveCount(1);
      await expect(frame(page)).toHaveAttribute('role', 'status');
      await expect(frame(page)).toHaveAttribute('aria-atomic', 'false');
      await expect(notices(page)).toHaveCount(0);
    });
  }
});
