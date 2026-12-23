// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');
const { openMore } = require('./helpers/edit-box');
const { openMenu } = require('./helpers/toolbar');

/**
 * §C311: as a unit opens, the page draws the rows again when the terms arrive and again when the repetitions do. A box
 * opened with Breyta before that stays open, and its row gets what arrived.
 *
 * Each test holds one of the two answers until the box is open. What the answer adds to the open row (a marked term, the
 * "Þegar samþykkt" hint) shows that the redraw has happened, so a check after it is a check of the redrawn row.
 *
 * READ-ONLY: nothing is written to the server. The unit's answers are rewritten on this page.
 */
const BOOK = '__e2e-fixture__';
const MODULE = 'm68664';
const MODULE_URL = `/api/segment-editor/${BOOK}/1/${MODULE}`;
const EN = 'Matter has mass.';
const IS = 'Efni hefur massa og tekur rúm.';

/** @typedef {'terms' | 'repetitions'} Late */
/** What each answer holds for the row, and what the row shows of it. */
const LATE = {
  terms: {
    /** @param {string} segmentId */
    answer: (segmentId) => ({
      termMatches: {
        [segmentId]: {
          matches: [{ english: 'Matter', icelandic: 'efni', status: 'approved', headwordId: 1 }],
          issues: [],
        },
      },
    }),
    shown: '.col-en .term-highlight',
  },
  repetitions: {
    /** @param {string} segmentId */
    answer: (segmentId) => ({
      repetitions: [
        {
          segmentId,
          suggestion: { is_text: IS, book: 'efnafraedi-2e', chapter: 3, module_id: 'm68000' },
        },
      ],
    }),
    shown: '.repetition-hint',
  },
};

/**
 * Open the unit with one answer held, and the first paragraph's box opened with Breyta.
 * @param {import('@playwright/test').Page} page
 * @param {Late} late the answer to hold
 */
async function openBoxBefore(page, late) {
  let segmentId = '';
  let release = () => {};
  const held = new Promise((resolve) => (release = () => resolve(undefined)));
  await loginAs(page, 'admin');
  await page.route(`**${MODULE_URL}`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const data = await response.json();
    Object.assign(data, { mayWrite: true, edits: {}, acceptances: {}, otherPendingSegments: [] });
    const para = data.segments.find((/** @type {any} */ s) => s.segmentType === 'para');
    Object.assign(para, { en: EN, is: IS });
    segmentId = para.segmentId;
    await route.fulfill({ response, json: data });
  });
  for (const what of /** @type {Late[]} */ (['terms', 'repetitions'])) {
    await page.route(`**${MODULE_URL}/${what}`, async (route) => {
      if (what === late) await held;
      await route.fulfill({
        json: what === late ? LATE[what].answer(segmentId) : { termMatches: {}, repetitions: [] },
      });
    });
  }
  const other = page.waitForResponse((r) =>
    r.url().endsWith(`${MODULE_URL}/${late === 'terms' ? 'repetitions' : 'terms'}`)
  );
  await page.goto(`/editor?book=${BOOK}&chapter=1&module=${MODULE}`);
  await expect(page.locator('#editor-container')).toBeVisible({ timeout: 15000 });
  await other;
  await page.waitForTimeout(300); // the other answer's own redraw: these tests are about the held one's
  const row = page.locator(`#segments-body tr[data-segment-id="${segmentId}"]`);
  await pressInRow(row.locator('.btn-edit'));
  const box = row.locator('.edit-panel.active textarea');
  await expect(box).toBeFocused();
  return {
    row,
    box,
    /** Let the held answer through, and wait until the row shows what it brought. */
    arrive: async () => {
      await expect(row.locator(LATE[late].shown)).toHaveCount(0);
      release();
      await expect(row.locator(LATE[late].shown)).toHaveCount(1);
    },
  };
}

for (const late of /** @type {Late[]} */ (['terms', 'repetitions'])) {
  test.describe(`the ${late} arrive after Breyta`, () => {
    test('the box stays open, and the next key goes into it where the caret stood', async ({
      page,
    }) => {
      const { box, arrive } = await openBoxBefore(page, late);
      await box.evaluate((/** @type {HTMLTextAreaElement} */ el) => el.setSelectionRange(4, 4));
      await arrive();
      await expect(box).toBeFocused();
      await page.keyboard.type('X');
      await expect(box).toHaveValue('EfniX hefur massa og tekur rúm.');
    });

    test('a category and a note chosen before any text is typed are kept', async ({ page }) => {
      const { row, arrive } = await openBoxBefore(page, late);
      await row.locator('.edit-panel select').selectOption('terminology');
      await row.locator('.edit-panel input[type="text"]').fill('athuga síðar');
      await arrive();
      await expect(row.locator('.edit-panel.active select')).toHaveValue('terminology');
      await expect(row.locator('.edit-panel.active input[type="text"]')).toHaveValue(
        'athuga síðar'
      );
    });

    test('an open Meira stays open', async ({ page }) => {
      const { row, arrive } = await openBoxBefore(page, late);
      await openMore(row);
      await arrive();
      await expect(row.locator('.edit-panel.active .btn-revert')).toBeVisible();
    });
  });
}

test('a term looked up from a box that stayed open goes into it, where its caret stood', async ({
  page,
}) => {
  const { box, arrive } = await openBoxBefore(page, 'terms');
  await page.route('**/api/segment-editor/terminology/lookup?**', (route) =>
    route.fulfill({ json: { terms: [{ english: 'atom', icelandic: 'frumeind' }] } })
  );
  await box.evaluate((/** @type {HTMLTextAreaElement} */ el) => el.setSelectionRange(5, 5));
  await openMenu(page, 'search');
  await page.locator('#term-lookup').fill('atom');
  await arrive();
  await page.locator('#term-lookup-results.active [data-term="frumeind"]').click();
  await expect(box).toHaveValue('Efni frumeindhefur massa og tekur rúm.');
});

test('a second press where the mouse last pressed in the box is still answered', async ({
  page,
}) => {
  const { box, arrive } = await openBoxBefore(page, 'terms');
  await page.waitForTimeout(600); // past the double click on Breyta, which the page does not answer (B4)
  const place = await box.boundingBox();
  if (!place) throw new Error('the box is not drawn');
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.__refused = [];
    document.addEventListener('mousedown', (e) => w.__refused.push(e.defaultPrevented));
  });
  await page.mouse.click(place.x + 40, place.y + 15);
  await arrive();
  await page.mouse.click(place.x + 40, place.y + 15);
  expect(await page.evaluate(() => /** @type {any} */ (window).__refused)).toEqual([false, false]);
});

test('Hætta við still closes a box that stayed open, and asks nothing', async ({ page }) => {
  const { row, box, arrive } = await openBoxBefore(page, 'terms');
  let asked = 0;
  page.on('dialog', (dialog) => {
    asked += 1;
    dialog.accept();
  });
  await arrive();
  await expect(box).toBeVisible();
  await row.getByRole('button', { name: 'Hætta við', exact: true }).click();
  await expect(box).toHaveCount(0);
  expect(asked).toBe(0);
});

test('a filter change still closes a box with nothing typed in it', async ({ page }) => {
  const { row, box, arrive } = await openBoxBefore(page, 'terms');
  await arrive();
  await expect(box).toBeVisible();
  await page.locator('#filter-type').evaluate((/** @type {HTMLSelectElement} */ el) => {
    el.value = 'para';
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(row).toHaveCount(1);
  await expect(box).toHaveCount(0);
});
