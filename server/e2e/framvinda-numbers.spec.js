// @ts-check
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');
const { pickEditableSegment } = require('./helpers/segments');

/**
 * IR-28, the numbers (interface design three, build note 5), on Framvinda (/progress).
 *
 * The first test answers the page's progress request with a stub, so the page's own arithmetic is what is read:
 * "Bútar í vinnslu" is handled less reviewed, "Yfirfarnir" is the handled rows, and no percentage reaches 100 while
 * a row is left. The server's side is in server/__tests__/framvindaNumbers.test.js.
 *
 * The second runs on real data. In efnafraedi-2e's unit m68683, which no other spec touches, it saves one edit and
 * confirms one other row, then reads the unit's own progress bar and Framvinda's row for the unit: the two must name
 * the same number of handled rows. Chapter 1's units carry committed study-freeze markers, so the save writes no
 * MT edit-lock marker.
 */
const UI = new Function(
  `${fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'ui-strings.js'), 'utf8')}; return UI;`
)();
const BOOK = 'efnafraedi-2e';
const IR28_ADMIN_ID = 88281;

/** @param {string} moduleId @param {number} segmentCount @param {number} approved @param {number} handled @param {string} status */
const stubUnit = (moduleId, segmentCount, approved, handled, status) => ({
  moduleId,
  hasFaithful: false,
  segmentCount,
  segmentsEdited: 7,
  segmentsApproved: approved,
  segmentsHandled: handled,
  pending: 0,
  rejected: 0,
  discuss: 0,
  status,
  reviewStatus: null,
});

const STUB = {
  book: BOOK,
  summary: {
    totalModules: 2,
    modulesComplete: 1,
    modulesInProgress: 1,
    modulesNotStarted: 0,
    segmentsTotal: 204,
    segmentsEdited: 10,
    segmentsApproved: 50,
    segmentsHandled: 60,
    percentComplete: 24.5,
  },
  attention: { pendingReviews: 0, discussEdits: 0 },
  chapters: [
    {
      chapter: 1,
      modules: 2,
      segmentsTotal: 204,
      segmentsEdited: 10,
      segmentsApproved: 203,
      segmentsHandled: 203,
      percentComplete: 99.5,
      modulesComplete: 1,
      modulesInProgress: 1,
      modulesNotStarted: 0,
      needsAttention: [],
      moduleDetails: [
        stubUnit('m1', 202, 201, 201, 'in-progress'),
        stubUnit('m2', 2, 2, 2, 'complete'),
      ],
    },
  ],
};

/** The unit's row on Framvinda's chapter tab. @param {import('@playwright/test').Page} page @param {string} moduleId */
const unitRow = (page, moduleId) =>
  page.locator('#detail-modules-body tr').filter({ has: page.locator(`td[title="${moduleId}"]`) });

test.describe('IR-28: Framvinda counts what the unit counts', () => {
  test('in progress is handled less reviewed, Yfirfarnir is handled, and nothing reads 100% with a row left', async ({
    page,
  }) => {
    await page.route('**/api/status/*/editorial-progress', (route) =>
      route.fulfill({ json: STUB })
    );
    await loginAs(page, 'admin');
    await page.goto('/progress');

    await expect(page.locator('#stat-segments-approved')).toHaveText('50');
    await expect(page.locator('#stat-segments-edited')).toHaveText('10');
    const ch1 = page.locator('#chapter-list .chapter-row[onclick="showChapterDetail(1)"]');
    await expect(ch1.locator('.chapter-pct')).toHaveText('99%');

    await ch1.click();
    await expect(page.locator('#detail-pct')).toHaveText('99%');
    const m1 = unitRow(page, 'm1').locator('td');
    await expect(m1.nth(1)).toContainText('99%');
    await expect(m1.nth(3)).toHaveText('201');
    await expect(m1.nth(4)).toHaveText('201');
    // Control: a unit with every row done reads 100%.
    await expect(unitRow(page, 'm2').locator('td').nth(1)).toContainText('100%');
  });

  test("a mixed unit: Framvinda's Yfirfarnir names the rows the unit's own bar counts", async ({
    page,
  }) => {
    // This test writes an edit and a confirmation into a chemistry unit, so it writes as a user of its own
    // (unused by every other spec), as editor-workflow.spec.js does, never as the shared default admin.
    await loginAs(page, 'admin', IR28_ADMIN_ID, { username: 'test-admin-ir28' });
    const API = `/api/segment-editor/${BOOK}/1/m68683`;
    const picked = await pickEditableSegment(page.request, {
      book: BOOK,
      chapter: '1',
      moduleId: 'm68683',
      suffix: ` IR-28 ${Date.now()}`,
    });
    const saved = await page.request.post(`${API}/edit`, {
      data: {
        segmentId: picked.segmentId,
        originalContent: picked.originalContent,
        editedContent: picked.editedContent,
        category: 'accuracy',
        baseSha256: picked.baseSha256,
      },
    });
    expect(saved.status(), await saved.text()).toBe(200);

    await page.goto(`/editor?book=${BOOK}&chapter=1&module=m68683`);
    const accept = page.locator('#segments-body .btn-accept').last();
    await expect(accept).toBeAttached({ timeout: 15000 });
    const posted = page.waitForResponse(
      (r) => r.url().endsWith('/accept') && r.request().method() === 'POST'
    );
    await pressInRow(accept);
    expect((await posted).status()).toBe(200);

    const data = await (await page.request.get(API)).json();
    const handled = data.segments.filter(
      (/** @type {any} */ s) =>
        (data.edits[s.segmentId] || []).length > 0 || !!data.acceptances?.[s.segmentId]
    ).length;
    const reviewed = data.segments.filter(
      (/** @type {any} */ s) =>
        !!data.acceptances?.[s.segmentId] ||
        (data.edits[s.segmentId] || []).some((/** @type {any} */ e) => e.status === 'approved')
    ).length;
    expect(handled).toBeGreaterThanOrEqual(2);
    await page.reload();
    await expect(page.locator('#module-progress-text')).toHaveText(
      UI.segmentEditor.remaining(data.segments.length - handled, data.segments.length),
      { timeout: 15000 }
    );

    await page.goto('/progress');
    await expect(page.locator('#book-select')).not.toHaveValue('');
    if ((await page.locator('#book-select').inputValue()) !== BOOK) {
      await page.selectOption('#book-select', BOOK);
    }
    const ch1 = page.locator('#chapter-list .chapter-row[onclick="showChapterDetail(1)"]');
    await expect(ch1).toBeVisible({ timeout: 15000 });
    await ch1.click();
    const cells = unitRow(page, 'm68683').locator('td');
    await expect(cells.nth(3)).toHaveText(String(handled));
    await expect(cells.nth(4)).toHaveText(String(reviewed));
  });
});
