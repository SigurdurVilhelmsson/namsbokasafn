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

/**
 * Pin the unit's figure list to the first answer this page gets. Register it before the unit is opened.
 *
 * figure-review.spec.js saves real figure blocks on the fixture's m68664, and in CI it runs beside this file. A block
 * it changes while this page is open is not noise here: the rebuild after a save keeps the old text on screen as the
 * editor's own unsaved text, stores it as a draft, and the unit then opens with its fold open to show that text
 * (figRestoreDraft). That is the state a fold test reads, so the figures this page sees must not move under it.
 */
async function pinFigures(page, unit) {
  let pinned = null;
  await page.route(`**${apiOf(unit)}/figures`, async (route) => {
    if (pinned) return route.fulfill({ json: pinned });
    const res = await route.fetch();
    pinned = await res.json();
    return route.fulfill({ response: res, json: pinned });
  });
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
  const figures = await listFigures(page, CHEM);
  expect(figures.length).toBeGreaterThan(0);
  // A review note on the first figure: chemistry has none stored, and it is for the reviewers, not this reader.
  await page.route(`**${apiOf(CHEM)}/figures`, async (route) => {
    const answer = await (await route.fetch()).json();
    answer.figures[0].note = 'zz athugasemd';
    await route.fulfill({ json: answer });
  });
  await openUnit(page, CHEM);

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
  await expect(fold(page)).not.toContainText('zz athugasemd');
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
  // PROBE (not to commit): another writer changes one block ON DISK after this page opened; afterEach restores it.
  {
    const fsP = require('fs');
    const side = require('path').join(__dirname, '..', '..', 'books', '__e2e-fixture__', 'figure-text', 'CNX_Chem_01_01_WaterDom.is.json');
    const before = fsP.readFileSync(side, 'utf8');
    if (before.split('"Element": "Frumefni"').length !== 2) throw new Error('probe: anchor not found exactly once');
    global.__probeRestore = () => fsP.writeFileSync(side, before);
    global.__probeBodies = [];
    page.on('response', (r) => {
      if (r.request().method() === 'GET' && r.url().endsWith('/figures')) global.__probeBodies.push(r.text().catch(() => ''));
    });
    fsP.writeFileSync(side, before.replace('"Element": "Frumefni"', '"Element": "Þáttur"'));
  }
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
  // PROBE (not to commit): another writer changes one block ON DISK after this page opened; afterEach restores it.
  {
    const fsP = require('fs');
    const side = require('path').join(__dirname, '..', '..', 'books', '__e2e-fixture__', 'figure-text', 'CNX_Chem_01_01_WaterDom.is.json');
    const before = fsP.readFileSync(side, 'utf8');
    if (before.split('"Element": "Frumefni"').length !== 2) throw new Error('probe: anchor not found exactly once');
    global.__probeRestore = () => fsP.writeFileSync(side, before);
    global.__probeBodies = [];
    page.on('response', (r) => {
      if (r.request().method() === 'GET' && r.url().endsWith('/figures')) global.__probeBodies.push(r.text().catch(() => ''));
    });
    fsP.writeFileSync(side, before.replace('"Element": "Frumefni"', '"Element": "Þáttur"'));
  }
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

  // Left and opened again: folded, as every unit opens. The cards on screen are marked first, so the read below
  // waits for a card only the reopened unit can draw: by then the page has handled that unit's figures in full.
  await page
    .locator('[data-figure-card]')
    .evaluateAll((cards) =>
      cards.forEach((card) => card.setAttribute('data-e2e-before-leave', ''))
    );
  await page.getByRole('button', { name: 'Til baka' }).click();
  answered = again();
  await page.locator(`.module-card[title^="${FIXTURE.module}"]`).click();
  await answered;
  await expect(
    page.locator('[data-figure-card]:not([data-e2e-before-leave])').first()
  ).toBeAttached(); // inside the fold, so hidden while it is closed
  await expect(line(page)).toBeVisible();
  expect(await isOpen(page)).toBe(false);
});

const previewAs = (page, role) => page.locator('#role-preview-select').selectOption(role);

test('the figures follow the role preview while a unit is open, and text typed comes back with the fields', async ({
  page,
}) => {
  await loginAs(page, 'admin');
  await openUnit(page, CHEM);
  await line(page).click();
  const field = page.locator('[data-block-input]').first();
  await field.fill('zz óvistað');

  await previewAs(page, 'head-editor');
  await expect(line(page)).toContainText('Þýddar myndir (');
  await expect(fold(page).locator('input, textarea, button')).toHaveCount(0);
  await expect(fold(page)).not.toContainText('zz óvistað');

  await previewAs(page, '');
  await expect(line(page)).toContainText('Myndatexti til yfirlestrar (');
  await expect(field).toHaveValue('zz óvistað');
  await expect(field).toBeVisible();
  await expect(fold(page).locator('[data-block-unsaved]')).toHaveCount(1);
});

test('an answer for the role no longer previewed is not drawn, and no change asks for nothing', async ({
  page,
}) => {
  await loginAs(page, 'admin');
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((resolve) => {
    release = () => resolve(undefined);
  });
  let asked = 0;
  await page.route(`**${apiOf(CHEM)}/figures`, async (route) => {
    asked += 1;
    if (asked === 1) await held;
    await route.continue();
  });
  await page.goto(`/editor?book=${CHEM.book}&chapter=${CHEM.chapter}&module=${CHEM.module}`);
  await expect(firstRow(page)).toBeVisible({ timeout: 15000 });
  await expect.poll(() => asked).toBe(1);

  await previewAs(page, 'head-editor');
  await expect(line(page)).toContainText('Þýddar myndir (');
  const late = page.waitForResponse((r) => r.url().endsWith(`${apiOf(CHEM)}/figures`));
  release();
  await late;
  // layout.js sends this event on every sign-in check, changed or not.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('roleVisibilityChanged')));
  await page.waitForTimeout(500);
  await expect(line(page)).toContainText('Þýddar myndir (');
  expect(asked).toBe(2);
});

test('figure text typed just before the unit is loaded again is kept', async ({ page }) => {
  await loginAs(page, 'admin');
  await openUnit(page, FIXTURE);
  // PROBE (not to commit): another writer changes one block ON DISK after this page opened; afterEach restores it.
  {
    const fsP = require('fs');
    const side = require('path').join(__dirname, '..', '..', 'books', '__e2e-fixture__', 'figure-text', 'CNX_Chem_01_01_WaterDom.is.json');
    const before = fsP.readFileSync(side, 'utf8');
    if (before.split('"Element": "Frumefni"').length !== 2) throw new Error('probe: anchor not found exactly once');
    global.__probeRestore = () => fsP.writeFileSync(side, before);
    global.__probeBodies = [];
    page.on('response', (r) => {
      if (r.request().method() === 'GET' && r.url().endsWith('/figures')) global.__probeBodies.push(r.text().catch(() => ''));
    });
    fsP.writeFileSync(side, before.replace('"Element": "Frumefni"', '"Element": "Þáttur"'));
  }
  await line(page).click();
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

  // Last, so that the draft timer (every 5 s) has had no turn when the page loads the unit again.
  const field = page.locator('[data-block-input]').first();
  await field.fill('zz óvistað');
  const answered = page.waitForResponse((r) => r.url().endsWith(`${apiOf(FIXTURE)}/figures`));
  await row.getByRole('button', { name: 'Vista', exact: true }).click();
  await answered;
  await expect(field).toHaveValue('zz óvistað');
});

/** This tab's stored figure draft for the open unit, or null. */
const storedDraft = (page, unit) =>
  page.evaluate((u) => {
    const w = /** @type {any} */ (window);
    const key = w.figureDrafts.figDraftKey(
      w.userStorage.userId(),
      u.book,
      u.chapter,
      u.module,
      w.tabGuard.tabId
    );
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw).figures : null;
  }, unit);

for (const sent of /** @type {const} */ (['a label', 'a note'])) {
  test(`figures that do not come back after ${sent} is sent: the rest of the typing is stored, and what was sent is not`, async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    await openUnit(page, FIXTURE);
    await line(page).click();
    const cards = page.locator('[data-figure-card]');
    const [first, second] = [cards.nth(0), cards.nth(1)];
    const name = (card) => card.getAttribute('data-figure-card');
    const [firstName, secondName] = [await name(first), await name(second)];
    const kept = second.locator('[data-block-input]').first();
    const keptKey = await kept.getAttribute('data-block-key');
    await kept.fill('zz óvistað');
    await second.locator('[data-figure-note-input]').fill('zz ósend');

    await page.route(`**${apiOf(FIXTURE)}/figures/**`, (route) =>
      route.request().method() === 'POST' ? route.fulfill({ json: { ok: true } }) : route.continue()
    );
    await page.route(`**${apiOf(FIXTURE)}/figures`, (route) =>
      route.fulfill({ status: 500, json: { error: 'stub' } })
    );
    if (sent === 'a label') {
      await first.locator('[data-block-input]').first().fill('zz send');
      await first.locator('[data-block-save]').first().click();
    } else {
      await first.locator('[data-figure-note-input]').fill('zz send');
      await first.locator('[data-figure-approve]').click();
    }
    await expect(cards).toHaveCount(0);

    const draft = await storedDraft(page, FIXTURE);
    expect(draft).toEqual({
      [String(secondName)]: { blocks: { [String(keptKey)]: 'zz óvistað' }, note: 'zz ósend' },
    });
    expect(Object.keys(draft)).not.toContain(firstName);
  });
}

test.afterEach(async ({ page }, info) => {
  try {
    if (global.__probeRestore) global.__probeRestore();
  } finally {
    global.__probeRestore = null;
  }
  if (!global.__probeBodies) return;
  const bodies = await Promise.all(global.__probeBodies);
  global.__probeBodies = null;
  const reached = bodies.filter((b) => b.includes('Þáttur')).length;
  const box = page.locator('[data-figure-card="CNX_Chem_01_01_WaterDom"] [data-block-key="Element"][data-block-input]');
  const has = (await box.count()) === 1;
  const val = has ? await box.inputValue() : '(no box)';
  const unsaved = has ? await box.evaluate((el) => el.closest('[data-block-unsaved]') !== null || el.hasAttribute('data-block-unsaved')) : null;
  const open = await page.locator('#figure-review-section').evaluate((el) => el.open).catch(() => null);
  console.log(`PROBE|${info.title.slice(0, 40)}|${info.status}|figures answers after injection: ${bodies.length}, with the change: ${reached}|WaterDom Element box: ${val}|unsaved: ${unsaved}|fold open: ${open}`);
});
