// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');

/**
 * The figure panel above the segment rows is folded to one line, and shown for reading only to a reader whose saves
 * the server refuses (register R-22; docs/superpowers/specs/2026-12-12-pass1-figure-panel-fold-design.md, [USER]
 * 2026-12-12).
 *
 * READ-ONLY: the one figure save and the one segment save here are stubbed, so no row and no figure file is written.
 * Figure review is open on the fixture book and closed to everyone but admins on chemistry, whose real unit is opened
 * here by a head editor: that runs the whole chain, from lib/heldBookWrites.js to what the page draws.
 */
const FIXTURE = { book: '__e2e-fixture__', chapter: '1', module: 'm68664' };
/** One figure, with no Icelandic text of its own: the panel has nothing to show. */
const FIXTURE_NO_FIGURES = { ...FIXTURE, module: 'm68663' };
const CHEM = { book: 'efnafraedi-2e', chapter: '1', module: 'm68664' };

const apiOf = (u) => `/api/segment-editor/${u.book}/${u.chapter}/${u.module}`;
const fold = (page) => page.locator('#figure-review-section');
const line = (page) => page.locator('#figure-review-section > summary');
const isOpen = (page) => fold(page).evaluate((el) => /** @type {HTMLDetailsElement} */ (el).open);
const firstRow = (page) => page.locator('#segments-body tr[data-segment-id]').first();
const topOfRows = (page) =>
  firstRow(page).evaluate((el) => Math.round(el.getBoundingClientRect().top + window.scrollY));

/** Open a unit by deep link and wait for its rows and its figures' answer. */
async function openUnit(page, unit) {
  const figures = page.waitForResponse((r) => r.url().endsWith(`${apiOf(unit)}/figures`));
  await page.goto(`/editor?book=${unit.book}&chapter=${unit.chapter}&module=${unit.module}`);
  await expect(firstRow(page)).toBeVisible({ timeout: 15000 });
  await figures;
}

/** The unit's figures as the server lists them. */
async function listFigures(page, unit) {
  const res = await page.request.get(`${apiOf(unit)}/figures`);
  expect(res.ok()).toBe(true);
  return (await res.json()).figures;
}

const oneLine = (s) => s.replace(/\s+/g, ' ').trim();

test('a unit opens with the figures folded to one line, and asks for no picture until it is opened', async ({
  page,
}) => {
  await loginAs(page, 'admin');
  const pictures = [];
  page.on('request', (r) => {
    if (/\/figures\/[^/]+\/image$/.test(r.url())) pictures.push(r.url());
  });
  await openUnit(page, FIXTURE);

  await expect(line(page)).toBeVisible();
  await expect(line(page)).toHaveText('Myndatexti til yfirlestrar (4)');
  expect(await isOpen(page)).toBe(false);
  await expect(page.locator('[data-figure-card]').first()).toBeHidden();

  await page.waitForLoadState('networkidle');
  expect(pictures).toEqual([]);

  // Control: opened, the cards show and the fixture's one picture is asked for.
  await line(page).click();
  await expect(page.locator('[data-figure-card]').first()).toBeVisible();
  await page.locator('[data-figure-image]').scrollIntoViewIfNeeded();
  await expect.poll(() => pictures.length).toBe(1);
});

test('chemistry, head editor: pictures and labels for reading, and nothing to press or fill in', async ({
  page,
}) => {
  await loginAs(page, 'head-editor');
  await openUnit(page, CHEM);
  const figures = await listFigures(page, CHEM);
  expect(figures.length).toBeGreaterThan(0);

  await expect(line(page)).toHaveText(`Þýddar myndir (${figures.length})`);
  await line(page).click();

  for (const fig of figures) {
    const card = page.locator(`[data-figure-card="${fig.basename}"]`);
    await expect(card).toContainText(fig.basename);
    await expect(card.locator('[data-figure-image]')).toHaveAttribute('src', fig.imageUrl);
    const shown = await card
      .locator('[data-figure-blocks] > li')
      .evaluateAll((rows) => rows.map((li) => [...li.children].map((c) => c.textContent || '')));
    expect(shown.map((r) => r.map(oneLine))).toEqual(
      Object.entries(fig.blocks).map(([en, is]) => [
        oneLine(en.replaceAll('|', ' ')),
        oneLine(String(is)),
      ])
    );
  }

  const review =
    'input, textarea, button, [data-figure-state], [data-block-warning], .figure-warning';
  await expect(fold(page).locator(review)).toHaveCount(0);
});

test('chemistry, admin: the same unit has its fields, buttons, state and warnings', async ({
  page,
}) => {
  await loginAs(page, 'admin');
  await openUnit(page, CHEM);
  const figures = await listFigures(page, CHEM);
  await expect(line(page)).toHaveText(`Myndatexti til yfirlestrar (${figures.length})`);
  await line(page).click();
  for (const hook of [
    '[data-block-input]',
    '[data-block-save]',
    '[data-figure-approve]',
    '[data-figure-state]',
    '[data-block-warning]',
  ]) {
    await expect(fold(page).locator(hook).first()).toBeVisible();
  }
});

test('an admin who previews the head editor role sees what a head editor sees', async ({
  page,
}) => {
  await loginAs(page, 'admin');
  await page.addInitScript(() => sessionStorage.setItem('rolePreviewOverride', 'head-editor'));
  await openUnit(page, CHEM);
  await expect(line(page)).toContainText('Þýddar myndir (');
  await expect(fold(page).locator('input, textarea, button')).toHaveCount(0);
});

for (const [what, unit, lineShown] of /** @type {const} */ ([
  ['a unit with figures', FIXTURE, true],
  ['a unit with none', FIXTURE_NO_FIGURES, false],
])) {
  test(`${what}: the rows stand where they stood when the figures arrive`, async ({ page }) => {
    await loginAs(page, 'head-editor');
    /** @type {() => void} */
    let release = () => {};
    const held = new Promise((resolve) => {
      release = () => resolve(undefined);
    });
    await page.route(`**${apiOf(unit)}/figures`, async (route) => {
      await held;
      await route.continue();
    });
    await page.goto(`/editor?book=${unit.book}&chapter=${unit.chapter}&module=${unit.module}`);
    await expect(firstRow(page)).toBeVisible({ timeout: 15000 });
    // Every other panel above the rows has settled: only the held answer is outstanding.
    let last = -1;
    await expect
      .poll(
        async () => {
          const before = last;
          last = await topOfRows(page);
          return last === before;
        },
        { intervals: [700, 700, 700, 700, 700] }
      )
      .toBe(true);
    await expect(line(page)).toBeHidden(); // nothing to press before the figures are here

    const answered = page.waitForResponse((r) => r.url().endsWith(`${apiOf(unit)}/figures`));
    release();
    await answered;
    if (lineShown) await expect(line(page)).toBeVisible();
    else {
      await page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 100)))
      );
      await expect(line(page)).toBeHidden();
    }
    expect(await topOfRows(page)).toBe(last);
  });
}

/** Store a figure draft as this tab stores its own, for the signed-in person and the unit on screen. */
const storeDraft = (page, unit, basename, blockKey, text) =>
  page.evaluate(
    async ([u, b, k, v]) => {
      const w = /** @type {any} */ (window);
      await w.userStorage.ready();
      const key = w.figureDrafts.figDraftKey(
        w.userStorage.userId(),
        u.book,
        u.chapter,
        u.module,
        w.tabGuard.tabId
      );
      localStorage.setItem(
        key,
        JSON.stringify({ ts: Date.now(), figures: { [b]: { blocks: { [k]: v } } } })
      );
      return key;
    },
    [unit, basename, blockKey, text]
  );

test('figure text typed and not saved opens the fold when it is restored', async ({ page }) => {
  await loginAs(page, 'admin');
  await openUnit(page, FIXTURE);
  expect(await isOpen(page)).toBe(false); // control: nothing stored, so it is folded
  const [fig] = await listFigures(page, FIXTURE);
  const blockKey = Object.keys(fig.blocks)[0];
  await storeDraft(page, FIXTURE, fig.basename, blockKey, 'zz óvistað');

  await openUnit(page, FIXTURE);
  const field = page.locator(
    `[data-figure-card="${fig.basename}"] [data-block-key="${blockKey}"][data-block-input]`
  );
  await expect(field).toHaveValue('zz óvistað');
  await expect(field).toBeVisible();
});

test('while review is closed, figure text stored earlier is neither shown nor deleted', async ({
  page,
}) => {
  await loginAs(page, 'head-editor');
  await openUnit(page, CHEM);
  const [fig] = await listFigures(page, CHEM);
  const blockKey = Object.keys(fig.blocks)[0];
  const key = await storeDraft(page, CHEM, fig.basename, blockKey, 'zz óvistað');
  const stored = () => page.evaluate((k) => localStorage.getItem(k), key);

  // The key is this page's own, the one its draft timer drops when nothing on the page is unsaved.
  await page.waitForTimeout(6000); // past the timer's next turn (every 5 s, figStartDraftTimer)
  expect(await stored()).toContain('zz óvistað');

  // Opened again, which is when a stored draft is restored and then dropped.
  await openUnit(page, CHEM);
  await expect(line(page)).toBeVisible();
  expect(await isOpen(page)).toBe(false);
  await expect(fold(page)).not.toContainText('zz óvistað');
  expect(await stored()).toContain('zz óvistað');
});

test('the fold stays open through a save and a reload of the unit, and closes when the unit is left', async ({
  page,
}) => {
  await loginAs(page, 'admin');
  await openUnit(page, FIXTURE);
  await line(page).click();
  expect(await isOpen(page)).toBe(true);

  // A figure save: the page asks for the figures again and rebuilds the cards.
  await page.route(`**${apiOf(FIXTURE)}/figures/*/block`, (route) =>
    route.fulfill({ json: { ok: true } })
  );
  const again = () => page.waitForResponse((r) => r.url().endsWith(`${apiOf(FIXTURE)}/figures`));
  let answered = again();
  await page.locator('[data-block-save]').first().click();
  await answered;
  await expect(page.locator('[data-figure-card]').first()).toBeVisible();
  expect(await isOpen(page)).toBe(true);

  // A segment save whose answer carries no `unit`: the page loads the whole unit again.
  await page.route(`**${apiOf(FIXTURE)}/edit`, (route) =>
    route.fulfill({
      json: { success: true, editId: 1, updated: false, termWarnings: [], qaFindings: [] },
    })
  );
  const row = firstRow(page);
  await row.getByRole('button', { name: 'Breyta', exact: true }).click();
  const box = row.locator('textarea');
  await box.fill(`${await box.inputValue()} zz`);
  answered = again();
  await row.getByRole('button', { name: 'Vista', exact: true }).click();
  await answered;
  await expect(page.locator('[data-figure-card]').first()).toBeVisible();
  expect(await isOpen(page)).toBe(true);

  // Left and opened again: folded, as every unit opens.
  await page.getByRole('button', { name: 'Til baka' }).click();
  answered = again();
  await page.locator(`.module-card[title^="${FIXTURE.module}"]`).click();
  await answered;
  await expect(line(page)).toBeVisible();
  expect(await isOpen(page)).toBe(false);
});
