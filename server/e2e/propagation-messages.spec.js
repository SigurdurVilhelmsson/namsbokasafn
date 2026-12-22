// @ts-check
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');
const { openMore } = require('./helpers/edit-box');

/**
 * Design two, IR-16 (row 2; docs/superpowers/specs/2026-12-13-pass1-messages-undo-returned-rows-design.md, approved by
 * [USER] on 2026-12-18): what "Beita víðar" says. The question names the chapters it would write in, and when nothing can
 * be written the message says why, instead of "finnst hvergi annars staðar", which is kept for a text found nowhere else.
 * Who may write where is the server's (servedPropagation.test.js); this spec reads what an editor is told.
 *
 * WHERE IT RUNS. Pass 1, the fixture book's unit m68664, opened to read. The preview is answered by a stub, so each case
 * decides what the server "found"; a POST to /propagate fails the test, and the question is dismissed, so nothing is
 * written. The person ids (36000-36999) and the username are this spec's own.
 */
const UI = new Function(
  `${fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'ui-strings.js'), 'utf8')}; return UI;`
)();

const BOOK = '__e2e-fixture__';
const CHAPTER = '1';
const MODULE = 'm68664';
const UNIT_URL = `/api/segment-editor/${BOOK}/${CHAPTER}/${MODULE}`;
const RUN_ID = Date.now();
const PERSON = { id: 36000 + (RUN_ID % 1000), username: `e2e-propagation-messages-${RUN_ID}` };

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

/** A row with a translation, its pane opened and left untyped, so the button sends no save first. */
async function openPane(page) {
  const res = await page.request.get(UNIT_URL);
  expect(res.status()).toBe(200);
  const seg = (await res.json()).segments.find((/** @type {any} */ s) => s.hasTranslation && s.is);
  expect(seg, 'harness: the unit has a translated row').toBeTruthy();
  const row = page.locator(`#segments-body tr[data-segment-id="${seg.segmentId}"]`);
  await pressInRow(row.locator('.btn-edit').first());
  await expect(row.locator('.edit-panel.active textarea')).toBeVisible();
  return row;
}

/**
 * Answer the preview with `answer`, fail on any write, and record every question the page asks (each is dismissed).
 * @returns {Promise<{ previews: string[], asked: string[], written: number[] }>}
 */
async function stubPropagation(page, answer) {
  const seen = {
    previews: /** @type {string[]} */ ([]),
    asked: /** @type {string[]} */ ([]),
    written: [],
  };
  await page.route(
    (url) => url.pathname === `${UNIT_URL}/propagation-preview`,
    (route) => {
      seen.previews.push(route.request().url());
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(answer),
      });
    }
  );
  await page.route(
    (url) => url.pathname === `${UNIT_URL}/propagate`,
    (route) => {
      seen.written.push(1);
      return route.fulfill({ status: 500, contentType: 'application/json', body: '{}' });
    }
  );
  page.on('dialog', (d) => {
    seen.asked.push(d.message());
    d.dismiss().catch(() => {});
  });
  return seen;
}

const propagationNotice = (page) =>
  page.locator('#toast-container .toast').filter({ hasText: 'Þessi texti' });

const skips = (reason, n) =>
  Array.from({ length: n }, (_, i) => ({ moduleId: 'm1', segmentId: `s${i}`, chapter: 2, reason }));

test.describe('Beita víðar: what the editor is told (design two, IR-16)', () => {
  test('nothing can be written: the message says why, in the approved words, and nothing is asked or sent', async ({
    page,
  }) => {
    await openUnit(page);
    const row = await openPane(page);
    const seen = await stubPropagation(page, {
      enNorm: 'x',
      eligible: [],
      skipped: [
        ...skips('already-matches', 5),
        ...skips('not-your-chapter', 3),
        ...skips('conflict', 2),
        ...skips('chapter-not-editable', 1),
        ...skips('no-layer', 1),
      ],
    });
    await openMore(row);
    await row.locator('.btn-propagate').click();
    await expect.poll(() => seen.previews.length).toBe(1);
    await expect(propagationNotice(page)).toHaveText([
      'Þessi texti birtist víðar en engu var breytt: 5 þegar með sömu þýðingu, 3 í köflum sem þú ritstýrir ekki, 2 þegar breytt, 2 sem ekki er hægt að breyta.',
    ]);
    expect(seen.asked).toEqual([]);
    expect(seen.written).toEqual([]);
  });

  test('a text found nowhere else keeps "finnst hvergi annars staðar"', async ({ page }) => {
    await openUnit(page);
    const row = await openPane(page);
    const seen = await stubPropagation(page, { enNorm: 'x', eligible: [], skipped: [] });
    await openMore(row);
    await row.locator('.btn-propagate').click();
    await expect.poll(() => seen.previews.length).toBe(1);
    await expect(propagationNotice(page)).toHaveText([UI.segmentEditor.propagateNone]);
    expect(seen.asked).toEqual([]);
  });

  test('places it can write: the question names their chapters, and a dismissed question sends nothing', async ({
    page,
  }) => {
    await openUnit(page);
    const row = await openPane(page);
    const at = (chapter, i) => ({ moduleId: `m${chapter}`, chapter, segmentId: `s${i}` });
    const seen = await stubPropagation(page, {
      enNorm: 'x',
      eligible: [at(5, 1), at(3, 2), at(5, 3)],
      skipped: [],
    });
    await openMore(row);
    await row.locator('.btn-propagate').click();
    await expect
      .poll(() => seen.asked)
      .toEqual([
        'Þessi texti birtist á 3 öðrum stað/stöðum (í köflum 3 og 5). Beita þýðingunni þar líka?',
      ]);
    await page.waitForTimeout(500);
    expect(seen.written).toEqual([]);
  });
});
