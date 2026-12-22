// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');

/**
 * §C307 B5: the category of a change is optional ([USER], 2026-12-22). The list says so and explains each category, and
 * a category's tag on a row is a quiet word, so that colour is left to the row's status.
 *
 * READ-ONLY: a save is answered on this page and never reaches the server. The unit's answer is rewritten too.
 */
const BOOK = '__e2e-fixture__';
const MODULE = 'm68664';
const MODULE_URL = `/api/segment-editor/${BOOK}/1/${MODULE}`;
const USERNAME = 'e2e-b5-category';
const NAMES = ['Hugtök', 'Nákvæmni', 'Læsileiki', 'Stíll', 'Úrfelling'];
const VALUES = ['terminology', 'accuracy', 'readability', 'style', 'omission'];

/** Open the fixture unit, five of its rows holding an edit of each category. @param {import('@playwright/test').Page} page */
async function openUnit(page) {
  await loginAs(page, 'admin', 88791, { username: USERNAME });
  /** @type {any[]} */
  let paras = [];
  await page.route(`**${MODULE_URL}`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const data = await response.json();
    Object.assign(data, { mayWrite: true, edits: {}, acceptances: {}, otherPendingSegments: [] });
    paras = data.segments.filter((/** @type {any} */ s) => s.segmentType === 'para');
    paras[0].is = 'Efni hefur massa og tekur rúm.';
    VALUES.forEach((category, i) => {
      const seg = paras[i + 1];
      data.edits[seg.segmentId] = [
        {
          id: 990000 + i,
          segment_id: seg.segmentId,
          original_content: seg.is,
          edited_content: `${seg.is} Breytt.`,
          category,
          editor_note: null,
          editor_id: 'annar',
          editor_username: 'annar-ritstjori',
          status: 'approved',
          created_at: '2026-12-22 10:00:00',
        },
      ];
    });
    await route.fulfill({ response, json: data });
  });
  await page.goto(`/editor?book=${BOOK}&chapter=1&module=${MODULE}`);
  await expect(page.locator('#editor-container')).toBeVisible({ timeout: 15000 });
  const row = page.locator(`#segments-body tr[data-segment-id="${paras[0].segmentId}"]`);
  await expect(row).toBeVisible();
  return row;
}
/** @param {import('@playwright/test').Locator} row */
async function openBox(row) {
  await pressInRow(row.locator('.btn-edit'));
  await expect(row.locator('.edit-panel.active textarea')).toBeFocused();
}
/** @param {import('@playwright/test').Locator} row */
const list = (row) => row.locator('select[id^="cat-"]');

test('the list says it is optional, and explains each category in its own text', async ({
  page,
}) => {
  const row = await openUnit(page);
  await openBox(row);
  await expect(row.getByRole('combobox', { name: 'Flokkur breytingar (valkvætt)' })).toBeVisible();
  const options = await list(row)
    .locator('option')
    .evaluateAll((os) =>
      os.map((o) => ({
        value: /** @type {HTMLOptionElement} */ (o).value,
        text: (o.textContent || '').trim(),
        title: o.getAttribute('title'),
      }))
    );
  expect(options.map((o) => o.value)).toEqual(['', ...VALUES]); // what is stored did not change
  expect(options[0].text).toBe('Flokkur (valkvætt)');
  options.slice(1).forEach((o, i) => {
    expect(o.text).toMatch(new RegExp(`^${NAMES[i]} — \\S.{8,}`));
  });
  expect(options.map((o) => o.title)).toEqual(options.map(() => null)); // nothing only a mouse could find
  await expect(list(row)).toHaveValue('');
});

for (const [name, choice] of [
  ['without a category', ''],
  ['with one', 'style'],
]) {
  test(`a change is saved ${name}`, async ({ page }) => {
    const row = await openUnit(page);
    /** @type {any} */
    let sent = null;
    await page.route(`**${MODULE_URL}/edit`, async (route) => {
      sent = route.request().postDataJSON();
      await route.fulfill({ status: 500, json: { error: 'prófun' } }); // nothing is stored
    });
    await openBox(row);
    await row.locator('.edit-panel textarea').fill('Efni hefur massa og fyllir rúm.');
    if (choice) await list(row).selectOption(choice);
    await row.locator('[data-action="saveEdit"]').click();
    await expect.poll(() => sent).not.toBeNull();
    expect(sent.editedContent).toBe('Efni hefur massa og fyllir rúm.');
    expect(sent.category || '').toBe(choice);
  });
}

test("a category's tag has its short name, and leaves colour to the status", async ({ page }) => {
  await openUnit(page);
  const tags = page.locator('#segments-body .category-badge');
  await expect(tags).toHaveText(NAMES);
  const look = await tags.evaluateAll((els) =>
    els.map((el) => {
      const c = getComputedStyle(el);
      return [c.color, c.backgroundColor, c.borderTopColor].join(' | ');
    })
  );
  expect(new Set(look).size).toBe(1);
  const [color] = look[0].split(' | ');
  const taken = await page.evaluate(() =>
    ['--accent', '--info', '--success', '--warning', '--error'].map((token) => {
      const probe = document.createElement('i');
      probe.style.color = `var(${token})`;
      document.body.append(probe);
      const got = getComputedStyle(probe).color;
      probe.remove();
      return got;
    })
  );
  expect(taken).not.toContain(color);
});

test('no legend of colours is left, and the shortcut list is', async ({ page }) => {
  await openUnit(page);
  await expect(page.getByText('Litaskýring flokka')).toHaveCount(0);
  await expect(page.locator('#shortcuts-help summary')).toBeVisible();
});

test('the list and the note can be read, and the three buttons stay together', async ({ page }) => {
  const row = await openUnit(page);
  await openBox(row);
  for (const width of [1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    for (const value of ['', 'accuracy']) {
      await list(row).selectOption(value); // the empty text, and the longest
      const m = await row.locator('.edit-controls').evaluate((bar) => {
        const box = (/** @type {string} */ sel) =>
          /** @type {Element} */ (bar.querySelector(sel)).getBoundingClientRect();
        /** The width of a text in the control's own font. @param {string} sel @param {string} text */
        const needs = (sel, text) => {
          const el = /** @type {Element} */ (bar.querySelector(sel));
          const probe = document.createElement('span');
          probe.style.cssText = 'position:absolute;white-space:pre';
          probe.style.font = getComputedStyle(el).font;
          probe.textContent = text;
          document.body.append(probe);
          const w = probe.getBoundingClientRect().width;
          probe.remove();
          return w;
        };
        const mid = (/** @type {DOMRect} */ r) => r.top + r.height / 2;
        const buttons = [
          '[data-action="saveEdit"]',
          '[data-action="closeEditPanel"]',
          '.edit-more-button',
        ].map((s) => mid(box(s)));
        return {
          listSpare: box('select').width - 36 - needs('select', 'Flokkur (valkvætt)'), // 36: padding and arrow
          noteSpare: box('input').width - 18 - needs('input', 'Athugasemd (valkvætt)'),
          buttonsApart: Math.max(...buttons) - Math.min(...buttons),
          fieldsApart: Math.abs(mid(box('select')) - mid(box('input'))),
        };
      });
      expect(m.listSpare, `${width}`).toBeGreaterThanOrEqual(0);
      expect(m.noteSpare, `${width}`).toBeGreaterThanOrEqual(0);
      expect(m.buttonsApart, `${width}`).toBeLessThanOrEqual(3);
      expect(m.fieldsApart, `${width}`).toBeLessThanOrEqual(3);
    }
  }
});

test('at 390 px the open row makes the page no wider than the window', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const row = await openUnit(page);
  await openBox(row);
  const measured = await row.evaluate((tr) => ({
    page: document.documentElement.scrollWidth - window.innerWidth,
    list:
      /** @type {Element} */ (tr.querySelector('select')).getBoundingClientRect().right -
      /** @type {Element} */ (tr.querySelector('.edit-panel')).getBoundingClientRect().right,
  }));
  expect(measured.page).toBeLessThanOrEqual(0);
  expect(measured.list).toBeLessThanOrEqual(1);
});
