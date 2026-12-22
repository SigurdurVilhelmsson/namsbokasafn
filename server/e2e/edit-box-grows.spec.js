// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { recordErrorNotices } = require('./helpers/error-notices');
const {
  SCROLLBARS,
  scrollbarWidth,
  settled,
  docTop,
  viewRect,
  scrollPaddingTop,
} = require('./helpers/positions');

/**
 * IR-02, IR-08 and IR-05 (Pass 1 design 2026-12-13): the edit box grows and shrinks with its text and has no
 * scrollbar of its own, a click in the box puts the caret in the word clicked, and an opened box is brought into the
 * window together with its Vista button.
 *
 * READ-ONLY. Nothing is written to the server: every save is a stub, and long texts come from rewriting the unit GET
 * on this page alone (route.fetch + fulfill). The rows are taken from fixture m68664's second half of its first
 * half, past the rows sibling specs claim (helpers/segments.js), so a sibling's write cannot move them mid-test.
 *
 * The click test ports the method of the trial of 2026-12-13 (off-repo, c-trial2-np.cjs): each word's rect is read
 * from a Range over the backdrop's text nodes, which is the text the editor sees, and the caret the click leaves in
 * the textarea must fall inside that word.
 */
test.use(SCROLLBARS);

const BOOK = '__e2e-fixture__';
const CHAPTER = '1';
const MODULE = 'm68664';
const MODULE_URL = `/api/segment-editor/${BOOK}/${CHAPTER}/${MODULE}`;
const USER_ID = 88612;
const STUB_SAVED = { success: true, editId: 1, updated: false, termWarnings: [], qaFindings: [] };

/** The first row of the module this spec may use: the rows before it are claimed by sibling specs. */
const FIRST_OWN_INDEX = 27;

const lines = (n, word = 'line') =>
  Array.from({ length: n }, (_, i) => `${word} ${i + 1}`).join('\n');
/** A row's text where the test needs its pane small and the same on every run. */
const SHORT = 'A short text in the box.';
const LONG = Array.from({ length: 500 }, (_, i) => `word${i}`).join(' ') + ' end';
/** A text whose box is about 11,500 px tall (Review Focus 2): 520 lines at the box's line height. */
const TALL = lines(520, 'tall');
/** Text with markers whose delimiters were drawn bold in the backdrop only, long enough to wrap and to scroll. */
const MARKED = Array.from(
  { length: 8 },
  (_, i) =>
    `Step ${i + 1} [[i:hydrogen]] meets [[xref:fig|${i + 1}]] and [[b:oxygen]] to form water.`
).join(' ');
/**
 * The text clicked: MARKED, then words of every length from 2 to 10 characters, so that some line ends within a
 * scrollbar's width of the box's edge and breaks elsewhere if the two layers' widths differ.
 */
const VARIED = `${MARKED} ${Array.from({ length: 360 }, (_, i) => 'abcdefghij'.slice(0, 2 + ((i * 7) % 9))).join(' ')}`;
/** One unbroken 2,000-character URL, inside a link marker (its preview is the short link text). */
const LONG_LINK = `[[link:here|https://example.org/${'a'.repeat(2000 - 'https://example.org/'.length)}]]`;

const rowOf = (page, segmentId) =>
  page.locator(`#segments-body tr[data-segment-id="${segmentId}"]`);
const boxOf = (row) => row.locator('.edit-panel.active textarea');
const vistaOf = (row) => row.locator('.edit-panel.active .edit-controls [data-action="saveEdit"]');

/** Both background loads re-render the table; touch it only after they have. */
const backgroundLoads = (page) =>
  Promise.all([
    page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/terms`)),
    page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/repetitions`)),
  ]);

async function loadModuleJson(page) {
  const res = await page.request.get(MODULE_URL);
  expect(res.ok()).toBe(true);
  return res.json();
}

/** Rows from FIRST_OWN_INDEX on that no edit or acceptance has touched, in module order. */
function ownRows(data) {
  return data.segments
    .slice(FIRST_OWN_INDEX)
    .filter(
      (s) =>
        s.hasTranslation &&
        s.is &&
        !(data.edits[s.segmentId] || []).length &&
        !data.acceptances[s.segmentId]
    );
}

/**
 * Serve the unit with `rewrite` applied to its segments, on every GET this page sends, so a reload draws the rows
 * as the first load did.
 * @param {import('@playwright/test').Page} page
 * @param {(segments: Array<object>) => void} rewrite
 */
async function rewriteServes(page, rewrite) {
  await page.route(`**${MODULE_URL}`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const json = await response.json();
    rewrite(json.segments);
    await route.fulfill({ response, json });
  });
}

/** Serve these rows with SHORT as their English and their Icelandic. */
function shortRows(page, ids) {
  return rewriteServes(page, (segments) => {
    for (const seg of segments.filter((s) => ids.includes(s.segmentId))) {
      seg.en = SHORT;
      seg.is = SHORT;
    }
  });
}

/** The one change of GROWING_GROUP: it makes the row's text several lines longer, so the box grows. */
const GROWING_WORDS = Array.from({ length: 12 }, (_, i) => `a much longer wording ${i + 1}`).join(
  ' '
);
/** SHORT once the group is accepted. */
const GROWN = SHORT.replace('short', GROWING_WORDS);

/**
 * Serve the row with SHORT as its text and one suggestion group whose one change grows it. The group is stubbed into
 * the served module: the chapter suggestion-view.spec.js uses is served from the Fable layer now and offers none.
 */
function serveGrowingGroup(page, segmentId) {
  const group = {
    key: `${segmentId}#0|e2e-grow`,
    rulingId: 'e2e-grow',
    label: { en: 'short', is: 'longer' },
    changes: [
      {
        opId: `${segmentId}#e2e-grow-1`,
        find: 'short',
        replace: GROWING_WORDS,
        chainIndex: 0,
        occurrence: 1,
        category: 'term',
        runId: 'e2e',
      },
    ],
  };
  return rewriteServes(page, (segments) => {
    for (const seg of segments.filter((s) => s.segmentId === segmentId)) {
      seg.en = SHORT;
      seg.is = SHORT;
      seg.suggestions = { groups: [group], tagged: [] };
    }
  });
}

async function openModule(page) {
  const background = backgroundLoads(page);
  await page.goto(`/editor?book=${BOOK}&chapter=${CHAPTER}&module=${MODULE}`);
  await expect(page.locator('#editor-container')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#segments-body tr').first()).toBeVisible({ timeout: 10000 });
  await background;
}

/** Scroll the window, instantly, so the element's top stands `y` px below the window's top. */
async function putAt(page, locator, y) {
  await locator.evaluate((el, at) => {
    const top = el.getBoundingClientRect().top + window.scrollY - at;
    window.scrollTo({ top, behavior: 'instant' });
  }, y);
  await settled(page, () => page.evaluate(() => window.scrollY));
}

/** Click the centre of the element with the mouse, as an editor would: locator.click() can scroll on its own. */
async function mouseClick(page, locator) {
  const r = await viewRect(locator);
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  await page.mouse.move(x, y); // a closed row shows its buttons under the pointer (§C307 B3)
  const hit = await locator.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), {
    x,
    y,
  });
  expect(hit, 'nothing covers the point clicked').toBe(true);
  await page.mouse.click(x, y);
}

/** Open the row's pane through its Breyta, clicked where it stands. */
async function openByBreyta(page, row) {
  await mouseClick(page, row.locator('.btn-edit'));
  await expect(row.locator('.edit-panel.active')).toHaveCount(1);
}

/** Fill the open box and wait until its rendered text holds it (drawn even while hidden, 150 ms after the input). */
async function fillBox(row, text, shown) {
  await boxOf(row).fill(text);
  await expect(row.locator('.preview-panel')).toContainText(shown);
}

/** The open box's top and its Vista's bottom in the window, and the window's scroll, once they stand still. */
function openPlace(page, row) {
  return settled(page, async () => ({
    top: (await viewRect(boxOf(row))).top,
    vistaBottom: (await viewRect(vistaOf(row))).bottom,
    scrollY: await page.evaluate(() => Math.round(window.scrollY)),
  }));
}

/**
 * Click words of the open box in text order, each at the centre of its rect in the backdrop (the text the editor
 * sees), and read the caret the click leaves in the textarea. The words are the backdrop's runs of three or more
 * non-space characters within one text node; `stride` clicks every stride-th of them. A word is clicked only when
 * its rect lies inside the box's visible area, below the scroll padding and above the window's bottom, and the
 * textarea is the element hit there; its rect is read right before its click. A box that scrolls is paged through,
 * and the backdrop is followed to the textarea's scroll; a box taller than the window pages the window.
 * @returns {Promise<Array<{word: string, start: number, end: number, caret: number}>>}
 */
async function clickWords(page, row, { stride = 1 } = {}) {
  const box = boxOf(row);
  const found = await box.evaluate((ta) => {
    const bd = ta.parentElement.querySelector('.marker-backdrop');
    const words = [];
    const walker = document.createTreeWalker(bd, NodeFilter.SHOW_TEXT);
    let offset = 0;
    let node;
    while ((node = walker.nextNode())) {
      for (const m of node.data.matchAll(/\S{3,}/g)) {
        words.push({ word: m[0], start: offset + m.index, end: offset + m.index + m[0].length });
      }
      offset += node.data.length;
    }
    return { same: bd.textContent === ta.value, words };
  });
  expect(found.same, "control: the backdrop holds the box's text").toBe(true);
  const results = [];
  for (const target of found.words.filter((_, i) => i % stride === 0)) {
    for (let tries = 0; tries < 60; tries += 1) {
      const at = await box.evaluate((ta, { start, end }) => {
        const bd = ta.parentElement.querySelector('.marker-backdrop');
        const walker = document.createTreeWalker(bd, NodeFilter.SHOW_TEXT);
        let offset = 0;
        let node;
        while ((node = walker.nextNode()) && offset + node.data.length < end)
          offset += node.data.length;
        const range = document.createRange();
        range.setStart(node, start - offset);
        range.setEnd(node, end - offset);
        const rects = range.getClientRects();
        if (rects.length !== 1) return 'skip'; // broken across two lines: no one centre
        const c = rects[0];
        const padding =
          parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
        const r = ta.getBoundingClientRect();
        const area = {
          top: Math.max(r.top + ta.clientTop, padding),
          bottom: Math.min(r.top + ta.clientTop + ta.clientHeight, window.innerHeight),
          left: r.left + ta.clientLeft,
          right: r.left + ta.clientLeft + ta.clientWidth,
        };
        if (c.bottom > area.bottom - 2) return 'below';
        if (c.top < area.top + 2 || c.left < area.left || c.right > area.right) return 'skip';
        const x = c.left + c.width / 2;
        const y = c.top + c.height / 2;
        return document.elementFromPoint(x, y) === ta ? { x, y } : 'skip';
      }, target);
      if (at === 'skip') break;
      if (at === 'below') {
        // Page the box if it scrolls, else the window; a word that neither brings into view is skipped.
        const moved = await box.evaluate((ta) => {
          const lineHeight = parseFloat(getComputedStyle(ta).lineHeight);
          if (ta.scrollTop + ta.clientHeight < ta.scrollHeight - 1) {
            ta.scrollTop += Math.max(lineHeight, ta.clientHeight - 2 * lineHeight);
            return true;
          }
          if (ta.getBoundingClientRect().bottom > window.innerHeight) {
            window.scrollBy({ top: window.innerHeight / 2, behavior: 'instant' });
            return true;
          }
          return false;
        });
        if (!moved) break;
        // The backdrop follows the textarea's scroll in a scroll handler: wait until both stand still.
        await settled(page, () =>
          box.evaluate((ta) => [
            ta.scrollTop,
            ta.parentElement.querySelector('.marker-backdrop').scrollTop,
            Math.round(window.scrollY),
          ])
        );
        continue;
      }
      await page.mouse.click(at.x, at.y);
      const caret = await box.evaluate((ta) => ta.selectionStart);
      results.push({ ...target, caret });
      break;
    }
  }
  return results;
}

test.describe('IR-02, IR-08, IR-05: the edit box', () => {
  /** @type {string[]} */
  let pageErrors;

  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'admin', USER_ID);
    pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
  });

  test.afterEach(() => {
    expect(pageErrors).toEqual([]);
  });

  test.describe('growth', () => {
    test('the box grows with its text and keeps no scrollbar or its room', async ({ page }) => {
      const [own] = ownRows(await loadModuleJson(page));
      await openModule(page);
      expect(await scrollbarWidth(page)).toBeGreaterThan(0);
      const row = rowOf(page, own.segmentId);
      await putAt(page, row, 150);
      await openByBreyta(page, row);
      await fillBox(row, lines(40), 'line 40');
      const box = await settled(page, () =>
        boxOf(row).evaluate((ta) => {
          // The room a layer keeps for a scrollbar: its width inside the borders less the width its text gets.
          const room = (el) => {
            const cs = getComputedStyle(el);
            const borders = parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth);
            return el.offsetWidth - borders - el.clientWidth;
          };
          return {
            height: ta.getBoundingClientRect().height,
            hidden: ta.scrollHeight - ta.clientHeight,
            lineHeight: parseFloat(getComputedStyle(ta).lineHeight),
            fieldSizing: getComputedStyle(ta).fieldSizing,
            boxRoom: room(ta),
            backdropRoom: room(ta.parentElement.querySelector('.marker-backdrop')),
          };
        })
      );
      expect(box.fieldSizing).toBe('content'); // control: this browser grows the box with its text
      expect(box.hidden).toBeLessThanOrEqual(1);
      expect(box.height).toBeGreaterThanOrEqual(40 * box.lineHeight);
      // A box that never scrolls keeps no room for a scrollbar, and its backdrop keeps none either, so both lines
      // run the box's full width.
      expect(box.boxRoom).toBeLessThanOrEqual(0.5);
      expect(box.backdropRoom).toBeLessThanOrEqual(0.5);
    });

    test("it shrinks back but never below today's 80 px", async ({ page }) => {
      const [own] = ownRows(await loadModuleJson(page));
      await openModule(page);
      expect(await scrollbarWidth(page)).toBeGreaterThan(0);
      const row = rowOf(page, own.segmentId);
      await putAt(page, row, 150);
      await openByBreyta(page, row);
      const height = () => boxOf(row).evaluate((ta) => ta.getBoundingClientRect().height);
      await fillBox(row, lines(40), 'line 40');
      expect(await settled(page, height)).toBeGreaterThan(80); // it grew first
      await boxOf(row).fill('');
      expect(Math.abs((await settled(page, height)) - 80)).toBeLessThanOrEqual(1);
    });
  });

  test.describe('clicks', () => {
    test('a click lands in the word clicked', async ({ page }) => {
      test.setTimeout(60000); // it pages the window through a long text
      const [own] = ownRows(await loadModuleJson(page));
      await openModule(page);
      expect(await scrollbarWidth(page)).toBeGreaterThan(0);
      const row = rowOf(page, own.segmentId);
      await putAt(page, row, 100);
      await openByBreyta(page, row);
      await fillBox(row, VARIED, 'abcdefghij');
      await boxOf(row).evaluate((ta) => {
        ta.scrollTop = 0;
        ta.scrollIntoView({ block: 'start', behavior: 'instant' });
      });
      await settled(page, () => viewRect(boxOf(row)));
      const clicks = await clickWords(page, row, { stride: 5 });
      const wrong = clicks.filter((c) => c.caret < c.start || c.caret > c.end);
      console.log(`click test: ${wrong.length} of ${clicks.length} clicks in the wrong word`);
      expect(clicks.length).toBeGreaterThanOrEqual(30);
      expect(wrong).toEqual([]);
    });

    test('the fallback keeps the cursor right', async ({ page }) => {
      test.setTimeout(60000); // it pages a fixed box through a long text
      const [own] = ownRows(await loadModuleJson(page));
      await openModule(page);
      expect(await scrollbarWidth(page)).toBeGreaterThan(0);
      // A browser without field-sizing: the @supports block goes, through the CSSOM.
      const deleted = await page.evaluate(() => {
        let n = 0;
        for (const sheet of [...document.styleSheets]) {
          let rules;
          try {
            rules = sheet.cssRules;
          } catch {
            continue; // a sheet from another origin cannot be read
          }
          for (let i = rules.length - 1; i >= 0; i -= 1) {
            const rule = rules[i];
            if (rule instanceof CSSSupportsRule && rule.conditionText.includes('field-sizing')) {
              sheet.deleteRule(i);
              n += 1;
            }
          }
        }
        return n;
      });
      const row = rowOf(page, own.segmentId);
      await putAt(page, row, 100);
      await openByBreyta(page, row);
      // Control: the box no longer sizes to its content.
      expect(await boxOf(row).evaluate((ta) => getComputedStyle(ta).fieldSizing)).not.toBe(
        'content'
      );
      await fillBox(row, VARIED, 'abcdefghij');
      // Control: the text scrolls the fixed box.
      const overflow = await boxOf(row).evaluate(
        (ta) => ta.scrollHeight - ta.clientHeight - parseFloat(getComputedStyle(ta).lineHeight)
      );
      expect(overflow).toBeGreaterThan(0);
      await boxOf(row).evaluate((ta) => {
        ta.scrollTop = 0;
        ta.scrollIntoView({ block: 'center', behavior: 'instant' });
      });
      await settled(page, () => viewRect(boxOf(row)));
      const clicks = await clickWords(page, row, { stride: 5 });
      const wrong = clicks.filter((c) => c.caret < c.start || c.caret > c.end);
      console.log(
        `fallback click test: ${wrong.length} of ${clicks.length} clicks in the wrong word`
      );
      expect(clicks.length).toBeGreaterThanOrEqual(30);
      expect(wrong).toEqual([]);
      // Scrolled to the end of its text, the box and its backdrop stand at the same place: they are the same height.
      await boxOf(row).evaluate((ta) => {
        ta.scrollTop = ta.scrollHeight;
      });
      const ends = await settled(page, () =>
        boxOf(row).evaluate((ta) => ({
          box: ta.scrollTop,
          backdrop: ta.parentElement.querySelector('.marker-backdrop').scrollTop,
        }))
      );
      expect(ends.box).toBeGreaterThan(0); // control: the box scrolled
      expect(Math.abs(ends.backdrop - ends.box)).toBeLessThanOrEqual(1);
      expect(deleted).toBe(1); // the rule was there to delete
    });

    // Guard: a box sized to its text must not size its column by that text.
    test('a long link does not widen the Icelandic column', async ({ page }) => {
      const [own] = ownRows(await loadModuleJson(page));
      await openModule(page);
      expect(await scrollbarWidth(page)).toBeGreaterThan(0);
      const row = rowOf(page, own.segmentId);
      await putAt(page, row, 150);
      await openByBreyta(page, row);
      const width = () => viewRect(page.locator('.segments-table th.col-is')).then((r) => r.width);
      const before = await settled(page, width);
      await fillBox(row, LONG_LINK, 'here');
      const after = await settled(page, width);
      expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
    });
  });

  test.describe('IR-05: the box and Vista are in the window when a row opens', () => {
    test('Breyta brings the box and Vista into view', async ({ page }) => {
      const [own] = ownRows(await loadModuleJson(page));
      await shortRows(page, [own.segmentId]);
      await openModule(page);
      expect(await scrollbarWidth(page)).toBeGreaterThan(0);
      const padding = await scrollPaddingTop(page);
      const row = rowOf(page, own.segmentId);
      // Where the box ends, read from the pane opened once and closed again (nothing typed, nothing asked).
      await putAt(page, row, 150);
      await openByBreyta(page, row);
      await settled(page, () => viewRect(vistaOf(row)));
      const boxBottom = await boxOf(row).evaluate((ta) =>
        Math.round(ta.getBoundingClientRect().bottom + window.scrollY)
      );
      const vistaBottom = await vistaOf(row).evaluate((el) =>
        Math.round(el.getBoundingClientRect().bottom + window.scrollY)
      );
      await row.getByRole('button', { name: 'Hætta við' }).click();
      await expect(row.locator('.edit-panel.active')).toHaveCount(0);
      // The window ends just below where the box will end, so its Vista will be out of the window.
      const innerHeight = await page.evaluate(() => window.innerHeight);
      await page.evaluate(
        (top) => window.scrollTo({ top, behavior: 'instant' }),
        boxBottom - innerHeight + 6
      );
      const scrollY = await settled(page, () => page.evaluate(() => Math.round(window.scrollY)));
      expect(vistaBottom - scrollY).toBeGreaterThan(innerHeight); // control: Vista would be out of view
      await openByBreyta(page, row);
      const place = await openPlace(page, row);
      expect(place.top).toBeGreaterThanOrEqual(padding);
      expect(place.vistaBottom).toBeLessThanOrEqual(innerHeight);
    });

    test('nothing moves when they are already in view', async ({ page }) => {
      const [own] = ownRows(await loadModuleJson(page));
      await shortRows(page, [own.segmentId]);
      await openModule(page);
      expect(await scrollbarWidth(page)).toBeGreaterThan(0);
      const padding = await scrollPaddingTop(page);
      const row = rowOf(page, own.segmentId);
      await putAt(page, row, 200);
      const before = (await viewRect(row)).top;
      await openByBreyta(page, row);
      const place = await openPlace(page, row);
      // Control: the box and Vista are in the window, so nothing had to move.
      expect(place.top).toBeGreaterThanOrEqual(padding);
      expect(place.vistaBottom).toBeLessThanOrEqual(await page.evaluate(() => window.innerHeight));
      // The row stands where it stood. Not window.scrollY: an open pane narrows the English column by a few px, the
      // rows above wrap anew, and the browser's scroll anchoring moves scrollY to keep this row in place.
      expect(Math.abs((await viewRect(row)).top - before)).toBeLessThanOrEqual(1);
    });

    test('a row taller than the window puts the box at the padding', async ({ page }) => {
      const [own] = ownRows(await loadModuleJson(page));
      await rewriteServes(page, (segments) => {
        const seg = segments.find((s) => s.segmentId === own.segmentId);
        seg.en = SHORT;
        seg.is = LONG;
      });
      await openModule(page);
      expect(await scrollbarWidth(page)).toBeGreaterThan(0);
      const padding = await scrollPaddingTop(page);
      const innerHeight = await page.evaluate(() => window.innerHeight);
      const row = rowOf(page, own.segmentId);
      // Breyta stands under the text (§C307 B2), so on a row this tall the editor has scrolled down to it.
      await putAt(page, row.locator('.btn-edit'), 300);
      await openByBreyta(page, row);
      const place = await openPlace(page, row);
      expect(Math.abs(place.top - padding)).toBeLessThanOrEqual(2);
      // Control: the box and its Vista cannot both be in the window.
      expect(place.vistaBottom - place.top).toBeGreaterThan(innerHeight - padding);
    });

    test('save-and-next shows the next box', async ({ page }) => {
      const data = await loadModuleJson(page);
      const [typed] = ownRows(data);
      const at = data.segments.findIndex((s) => s.segmentId === typed.segmentId);
      const next = data.segments
        .slice(at + 1)
        .find((s) => !(data.edits[s.segmentId] || []).length && !data.acceptances[s.segmentId]);
      expect(next, 'an unhandled row follows the typed one').toBeTruthy();
      await shortRows(page, [typed.segmentId, next.segmentId]);
      // The save is a stub whose answer carries the saved row, so the page draws it in place, as after a real save.
      const posts = [];
      await page.route(`**${MODULE_URL}/edit`, (route) => {
        posts.push(route.request().postDataJSON());
        return route.fulfill({
          json: {
            ...STUB_SAVED,
            unit: {
              book: BOOK,
              chapter: Number(CHAPTER),
              moduleId: MODULE,
              segmentIds: [route.request().postDataJSON().segmentId],
              edits: {},
              acceptances: {},
              suggestions: {},
              stats: data.stats,
              otherPendingSegments: data.otherPendingSegments,
            },
          },
        });
      });
      await openModule(page);
      expect(await scrollbarWidth(page)).toBeGreaterThan(0);
      const padding = await scrollPaddingTop(page);
      const innerHeight = await page.evaluate(() => window.innerHeight);
      const typedRow = rowOf(page, typed.segmentId);
      const nextRow = rowOf(page, next.segmentId);
      // Where the next box ends below the typed row, read from its pane opened once and closed again.
      await putAt(page, nextRow, 150);
      await openByBreyta(page, nextRow);
      await settled(page, () => viewRect(vistaOf(nextRow)));
      const nextBoxBelow = await boxOf(nextRow).evaluate(
        (ta, rowTop) => Math.round(ta.getBoundingClientRect().bottom + window.scrollY) - rowTop,
        await docTop(typedRow)
      );
      await nextRow.getByRole('button', { name: 'Hætta við' }).click();
      await expect(nextRow.locator('.edit-panel.active')).toHaveCount(0);

      await putAt(page, typedRow, 150);
      await openByBreyta(page, typedRow);
      await fillBox(typedRow, `${SHORT} edited`, 'edited');
      // The window ends just below where the next box will end, so its Vista will be out of the window.
      await page.evaluate(
        (top) => window.scrollTo({ top, behavior: 'instant' }),
        (await docTop(typedRow)) + nextBoxBelow - innerHeight + 6
      );
      await settled(page, () => page.evaluate(() => Math.round(window.scrollY)));
      await expect(boxOf(typedRow)).toBeFocused();
      await page.keyboard.press('Control+Enter');
      await expect(nextRow.locator('.edit-panel.active')).toHaveCount(1);
      await expect(boxOf(nextRow)).toBeFocused();
      expect(posts).toHaveLength(1);
      const place = await openPlace(page, nextRow);
      expect(place.top).toBeGreaterThanOrEqual(padding);
      expect(place.vistaBottom).toBeLessThanOrEqual(innerHeight);
    });

    test('Nota þessa þýðingu shows the box', async ({ page }) => {
      const [own] = ownRows(await loadModuleJson(page));
      // A repetition suggestion for the row, stubbed (the fixture holds no applied twin), many lines longer than the
      // row's own text: the box grows after the pane has opened.
      const suggestion = {
        is_text: Array.from({ length: 15 }, (_, i) => `suggested sentence ${i + 1}.`).join('\n'),
        book: 'efnafraedi-2e',
        chapter: 3,
        module_id: 'm68000',
      };
      await shortRows(page, [own.segmentId]);
      await page.route(`**${MODULE_URL}/repetitions`, (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ repetitions: [{ segmentId: own.segmentId, suggestion }] }),
        })
      );
      await openModule(page);
      expect(await scrollbarWidth(page)).toBeGreaterThan(0);
      const padding = await scrollPaddingTop(page);
      const innerHeight = await page.evaluate(() => window.innerHeight);
      const row = rowOf(page, own.segmentId);
      const insert = row.getByRole('button', { name: 'Nota þessa þýðingu' });
      await putAt(page, insert, innerHeight - 60); // near the window's bottom: the open pane reaches past it
      await mouseClick(page, insert);
      await expect(boxOf(row)).toHaveValue(suggestion.is_text);
      await expect(row.locator('.preview-panel')).toContainText('suggested sentence 15.');
      const place = await openPlace(page, row);
      expect(place.top).toBeGreaterThanOrEqual(padding);
      expect(place.vistaBottom).toBeLessThanOrEqual(innerHeight);
      await expect(boxOf(row)).toBeFocused();
    });

    test('accepting a suggestion group shows the box', async ({ page }) => {
      const [own] = ownRows(await loadModuleJson(page));
      await serveGrowingGroup(page, own.segmentId);
      await openModule(page);
      expect(await scrollbarWidth(page)).toBeGreaterThan(0);
      const padding = await scrollPaddingTop(page);
      const innerHeight = await page.evaluate(() => window.innerHeight);
      const row = rowOf(page, own.segmentId);
      // Breyta near the window's bottom: the open pane reaches past it, and is shown with its Vista at the bottom.
      await putAt(page, row.locator('.btn-edit'), innerHeight - 60);
      await openByBreyta(page, row);
      const nota = row.locator('button.sugg-nota');
      await expect(nota).toHaveCount(1);
      const before = await openPlace(page, row);
      const boxBefore = (await viewRect(boxOf(row))).height;
      // A click on Breyta pauses the suggestion buttons, and a click while they are paused is swallowed.
      await page.waitForFunction(() => !document.documentElement.hasAttribute('data-sugg-paused'));
      await mouseClick(page, nota);
      await expect(boxOf(row)).toHaveValue(GROWN);
      const place = await openPlace(page, row);
      // Control: the box alone grew by more than the room below Vista, so Vista would be out without a scroll.
      const grown = (await viewRect(boxOf(row))).height - boxBefore;
      expect(before.vistaBottom + grown).toBeGreaterThan(innerHeight);
      expect(place.top).toBeGreaterThanOrEqual(padding);
      expect(place.vistaBottom).toBeLessThanOrEqual(innerHeight);
    });

    test('accepting a suggestion group on a closed row opens it and shows the box', async ({
      page,
    }) => {
      const [own] = ownRows(await loadModuleJson(page));
      await serveGrowingGroup(page, own.segmentId);
      // A kept text for the row would ask a question first (confirmDiscardKept); any question is recorded here.
      const dialogs = [];
      page.on('dialog', (dialog) => {
        dialogs.push(dialog.message());
        return dialog.dismiss();
      });
      await openModule(page);
      expect(await scrollbarWidth(page)).toBeGreaterThan(0);
      // Control: no stored draft names the row (this browser is fresh), so the row holds no kept text.
      const stored = await page.evaluate(
        (id) =>
          Object.keys(localStorage).filter((k) => (localStorage.getItem(k) || '').includes(id)),
        own.segmentId
      );
      expect(stored).toEqual([]);
      const padding = await scrollPaddingTop(page);
      const innerHeight = await page.evaluate(() => window.innerHeight);
      const row = rowOf(page, own.segmentId);
      await expect(row.locator('.edit-panel.active')).toHaveCount(0); // the row is closed
      const nota = row.locator('button.sugg-nota');
      await expect(nota).toHaveCount(1);
      // Nota near the window's bottom: the open pane reaches past it, and the accepted text grows its box.
      await putAt(page, nota, innerHeight - 60);
      await page.waitForFunction(() => !document.documentElement.hasAttribute('data-sugg-paused'));
      await mouseClick(page, nota);
      await expect(row.locator('.edit-panel.active')).toHaveCount(1);
      await expect(boxOf(row)).toHaveValue(GROWN);
      const place = await openPlace(page, row);
      expect(place.top).toBeGreaterThanOrEqual(padding);
      expect(place.vistaBottom).toBeLessThanOrEqual(innerHeight);
      await expect(boxOf(row)).toBeFocused();
      expect(dialogs).toEqual([]);
    });

    test('a very tall text opens with the box at the padding', async ({ page }) => {
      const [own] = ownRows(await loadModuleJson(page));
      await rewriteServes(page, (segments) => {
        const seg = segments.find((s) => s.segmentId === own.segmentId);
        seg.en = SHORT;
        seg.is = TALL;
      });
      await openModule(page);
      expect(await scrollbarWidth(page)).toBeGreaterThan(0);
      const padding = await scrollPaddingTop(page);
      const row = rowOf(page, own.segmentId);
      // Breyta stands under the text (§C307 B2), so on a row this tall the editor has scrolled down to it.
      await putAt(page, row.locator('.btn-edit'), 300);
      await openByBreyta(page, row);
      const place = await openPlace(page, row);
      const box = await boxOf(row).evaluate((ta) => ({
        height: ta.getBoundingClientRect().height,
        hidden: ta.scrollHeight - ta.clientHeight,
      }));
      expect(Math.abs(place.top - padding)).toBeLessThanOrEqual(2);
      expect(box.hidden).toBeLessThanOrEqual(1);
      expect(box.height).toBeGreaterThan(11000);
      // Still usable: a key typed lands in the box at its caret, and the box stays where it is.
      await expect(boxOf(row)).toBeFocused();
      await page.keyboard.type('x');
      await expect(boxOf(row)).toHaveValue(`x${TALL}`);
      // The rendered text is redrawn 150 ms after the input: read the place only once it shows the key.
      await expect(row.locator('.preview-panel')).toContainText('xtall 1');
      expect((await openPlace(page, row)).top).toBe(place.top);
    });
  });

  // Guard: a text put back in its pane by the page (installDraft opens it with focus: false) must not scroll the
  // window while the editor types in another row.
  test('a restored draft does not move the row being typed in', async ({ page }) => {
    const data = await loadModuleJson(page);
    const [kept, ...rest] = ownRows(data);
    const keptAt = data.segments.findIndex((s) => s.segmentId === kept.segmentId);
    const typing = rest.find(
      (s) => data.segments.findIndex((x) => x.segmentId === s.segmentId) >= keptAt + 3
    );
    expect(typing, 'a free row three or more rows below the kept one').toBeTruthy();
    const typingAt = data.segments.findIndex((s) => s.segmentId === typing.segmentId);
    // The rows between are drawn tall, on every serve, so the kept row is far above the window.
    await rewriteServes(page, (segments) => {
      for (const seg of segments.slice(keptAt + 1, typingAt)) seg.en = LONG;
    });
    await openModule(page);
    expect(await scrollbarWidth(page)).toBeGreaterThan(0);
    const keptRow = rowOf(page, kept.segmentId);
    const typingRow = rowOf(page, typing.segmentId);

    // A kept text in the upper row: its save is refused (a stub) and the page reloads and puts the text back.
    await putAt(page, keptRow, 150);
    await openByBreyta(page, keptRow);
    await fillBox(keptRow, `${kept.is} kept`, 'kept');
    await page.route(
      `**${MODULE_URL}/edit`,
      (route) =>
        route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'DUPLICATE_ID', message: 'stub' }),
        }),
      { times: 1 }
    );
    const accept = (d) => d.accept().catch(() => {});
    page.on('dialog', accept);
    let reloaded = backgroundLoads(page);
    await keptRow.getByRole('button', { name: 'Vista', exact: true }).click();
    await reloaded;
    await expect(keptRow.locator('.draft-notice[data-notice="DUPLICATE_ID"]')).toBeVisible();
    page.off('dialog', accept);

    // Typing in the lower row, its box in the middle of the window.
    await putAt(page, typingRow, 150);
    await openByBreyta(page, typingRow);
    await fillBox(typingRow, `${typing.is} typed`, 'typed');
    const typingBox = boxOf(typingRow);
    await typingBox.evaluate((ta) => {
      ta.focus();
      ta.setSelectionRange(3, 5);
    });
    await putAt(page, typingBox, 300);
    // Control: the kept row's box is out of the window, above it.
    expect((await viewRect(boxOf(keptRow))).bottom).toBeLessThan(0);
    const before = await viewRect(typingBox);

    // Recorded, not read: the kept row's refusal left a notice on screen, and the same error again would replace it,
    // leaving the screen as it was.
    const notices = await recordErrorNotices(page);
    const asked = [];
    const record = (d) => {
      asked.push(d.message());
      d.dismiss().catch(() => {});
    };
    page.on('dialog', record);
    reloaded = backgroundLoads(page);
    await page.evaluate((m) => window.loadModule(m, { force: true }), MODULE);
    await reloaded;
    await page.waitForTimeout(300); // the two background re-renders have run (not a wait for a scroll)
    page.off('dialog', record);
    expect(asked).toEqual([]);
    expect(notices).toEqual([]); // nor an error notice (§C307 A2)
    // Control: the kept text was put back in its rebuilt row.
    await expect(boxOf(keptRow)).toHaveValue(`${kept.is} kept`);
    const after = await settled(page, () => viewRect(typingBox));
    expect(Math.abs(after.top - before.top)).toBeLessThanOrEqual(1);
    await expect(typingBox).toBeFocused();
  });
});
