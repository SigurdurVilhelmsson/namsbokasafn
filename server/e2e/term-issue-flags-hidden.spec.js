// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');
const { openMenu } = require('./helpers/toolbar');

/**
 * Register §C267, [USER]'s ruling of 2026-11-29 (option A): the segment editor does not show the term QA
 * issues (the module's "hugtakavandamál" chip, the "Hugtakavandamál" filter and the per-segment list)
 * until the QA population is defined. Measured first on the served chemistry text: 1.12 issues per
 * segment, 44.7% of segments flagged, and at least a third of the missing and tie flags on correct text.
 *
 * Two more displays showed the same warnings and were not in that change: the head editor's "Hugtakafrávik"
 * list above the rows, and the "Hugtakaviðvörun" message after a save. [USER] ruled them hidden too on
 * 2026-12-12 (docs/superpowers/specs/2026-12-12-c267-remaining-term-warnings-design.md).
 *
 * READ-ONLY: every save here is stubbed. GET /terms is stubbed with two matches and two issues, so every absence
 * in the first test is paired with a control showing the issue data reached the page (the "hugtök" chip counts the
 * stubbed matches). The real routes are asked separately: the issues are still computed, only their display is off.
 */
const BOOK = '__e2e-fixture__';
const CHAPTER = '1';
const MODULE = 'm68664';
const MODULE_URL = `/api/segment-editor/${BOOK}/${CHAPTER}/${MODULE}`;

const match = (english) => ({
  headwordId: 1,
  english,
  icelandic: 'próforð',
  subjects: ['chemistry'],
  status: 'approved',
  isPrimary: true,
  isFallback: false,
  isTied: false,
  position: 0,
  translations: [
    { id: 1, icelandic: 'próforð', subjects: ['chemistry'], status: 'approved', isPrimary: true },
  ],
});

test('the term issue flags are not shown, though the issues reach the page', async ({ page }) => {
  await loginAs(page, 'admin');
  const moduleRes = await page.request.get(MODULE_URL);
  expect(moduleRes.ok()).toBe(true);
  const segs = (await moduleRes.json()).segments.filter((s) => s.hasTranslation).slice(0, 2);
  expect(segs).toHaveLength(2);

  const termMatches = {
    [segs[0].segmentId]: {
      matches: [match('zzterm-one')],
      issues: [
        {
          type: 'missing',
          english: 'zzterm-one',
          expected: 'próforð',
          message: '„zzterm-one“ → „próforð“ fannst ekki',
        },
      ],
    },
    [segs[1].segmentId]: {
      matches: [match('zzterm-two')],
      issues: [
        {
          type: 'alternative',
          english: 'zzterm-two',
          expected: 'próforð',
          used: 'annað',
          message: '„zzterm-two“ → „próforð“ (notað: „annað“)',
        },
      ],
    },
  };
  await page.route(`**${MODULE_URL}/terms`, (route) =>
    route.fulfill({ json: { moduleId: MODULE, termMatches } })
  );

  const terms = page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/terms`));
  await page.goto(`/editor?book=${BOOK}&chapter=${CHAPTER}&module=${MODULE}`);
  await expect(page.locator('#segments-body tr').first()).toBeVisible({ timeout: 15000 });
  await terms;

  // Control: the stubbed term data reached the page.
  await expect(page.locator('#stats-bar .stat-chip.terms')).toContainText('2');

  // The three surfaces of the ruling.
  await expect(page.locator('#stats-bar .stat-chip.term-issues')).toHaveCount(0);
  await expect(page.locator('#filter-type option[value="term-issues"]')).toHaveCount(0);
  await expect(page.locator('#filter-type option[value="pending"]')).toHaveCount(1); // control
  await expect(
    page.locator('#segments-body .term-issue.missing, #segments-body .term-issue.alternative')
  ).toHaveCount(0);
});

test('the issues are still computed: GET /terms carries them', async ({ page }) => {
  await loginAs(page, 'admin');
  const res = await page.request.get(`${MODULE_URL}/terms`);
  expect(res.ok()).toBe(true);
  const { termMatches } = await res.json();
  const entries = Object.values(termMatches);
  expect(entries.length).toBeGreaterThan(0);
  for (const e of entries) expect(Array.isArray(e.issues)).toBe(true);
});

const EDITOR_URL = `/editor?book=${BOOK}&chapter=${CHAPTER}&module=${MODULE}`;

/** Stub the module's term report with one warning, and count the page's requests for it. */
async function stubReport(page) {
  const asked = [];
  await page.route(`**${MODULE_URL}/terminology-report`, (route) => {
    asked.push(route.request().url());
    return route.fulfill({
      json: {
        moduleId: MODULE,
        violations: [
          {
            headwordId: 1,
            english: 'zzterm-one',
            expected: 'próforð',
            count: 1,
            segments: [`${MODULE}:para:zz-1`],
          },
        ],
        checkedSegments: 1,
      },
    });
  });
  return asked;
}

/** Open the unit and wait for its GET /terms, which the page sends after the point where it asked for the report. */
async function openUnit(page) {
  const terms = page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/terms`));
  await page.goto(EDITOR_URL);
  await expect(page.locator('#segments-body tr').first()).toBeVisible({ timeout: 15000 });
  await terms;
}

for (const role of ['head-editor', 'admin']) {
  test(`${role}: the "Hugtakafrávik" list is neither asked for nor drawn when a unit opens`, async ({
    page,
  }) => {
    await loginAs(page, role);
    const asked = await stubReport(page);
    await openUnit(page);

    // Control: the box the list stood in is shown, with its other button.
    await openMenu(page, 'manage');
    await expect(page.locator('#review-summary-panel')).toBeVisible();
    await expect(page.locator('#btn-repetition-report')).toBeVisible();

    expect(asked).toEqual([]);
    await expect(page.locator('#review-summary-terms')).toBeEmpty();
  });
}

test('after a save: no list, no "Hugtakaviðvörun", and the number message still shows', async ({
  page,
}) => {
  // An admin: the fixture book is closed to editors (EDITOR_WRITABLE_BOOKS), so a head editor only reads it there and
  // its unit offers no Breyta (§C307 A1). The save is stubbed either way.
  await loginAs(page, 'admin');
  const asked = await stubReport(page);
  const { stats, otherPendingSegments } = await (await page.request.get(MODULE_URL)).json();
  await page.route(`**${MODULE_URL}/edit`, (route) =>
    route.fulfill({
      json: {
        success: true,
        editId: 1,
        updated: false,
        // As the route answers: the saved row, which the page draws in place instead of loading the unit again.
        unit: {
          book: BOOK,
          chapter: Number(CHAPTER),
          moduleId: MODULE,
          segmentIds: [route.request().postDataJSON().segmentId],
          edits: {},
          acceptances: {},
          suggestions: {},
          stats,
          otherPendingSegments,
        },
        termWarnings: [
          {
            type: 'missing',
            english: 'zzterm-one',
            expected: 'próforð',
            message: '„zzterm-one“ → „próforð“ fannst ekki',
          },
        ],
        qaFindings: [{ type: 'number', message: 'zz-tala: 12 vantar' }],
      },
    })
  );
  const unitLoads = [];
  page.on('request', (r) => {
    if (r.url().endsWith(MODULE_URL)) unitLoads.push(r.url());
  });
  await openUnit(page);

  const row = page.locator('#segments-body tr').first();
  await pressInRow(row.locator('.btn-edit'));
  const box = row.locator('textarea');
  await box.fill(`${await box.inputValue()} zz`);

  // The page refreshes its panels a moment after a save: GET /terms again, then the review summary in the same turn.
  const refreshed = page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/terms`));
  // Every message as it is put on the page: a toast leaves again on its own.
  await page.evaluate(() => {
    window.__toasts = [];
    new MutationObserver((records) => {
      for (const rec of records)
        for (const node of rec.addedNodes)
          if (node.nodeType === 1 && /\btoast\b/.test(node.className))
            window.__toasts.push(node.textContent);
    }).observe(document.body, { childList: true, subtree: true });
  });
  await row.getByRole('button', { name: 'Vista', exact: true }).click();

  // Control: the other message of the same save is shown. It comes after the term message's place in the code.
  await expect
    .poll(() => page.evaluate(() => window.__toasts.join('|')))
    .toContain('zz-tala: 12 vantar');
  expect(await page.evaluate(() => window.__toasts.join('|'))).not.toContain('zzterm-one');

  await refreshed; // control: the refresh happened, and not as part of loading the unit again
  expect(unitLoads).toHaveLength(1);
  expect(asked).toEqual([]);
  await expect(page.locator('#review-summary-terms')).toBeEmpty();
});

test('the report is still computed: its route answers with its list', async ({ page }) => {
  await loginAs(page, 'head-editor');
  const res = await page.request.get(`${MODULE_URL}/terminology-report`);
  expect(res.ok()).toBe(true);
  const body = await res.json();
  expect(Array.isArray(body.violations)).toBe(true);
  expect(body.checkedSegments).toBeGreaterThan(0);
});
