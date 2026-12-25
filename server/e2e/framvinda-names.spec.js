// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');

/**
 * IR-28, the names, on Framvinda (/progress; interface design three, build note 7): the lines that need attention
 * come named and in Icelandic, and the page adds no "K1: " before them; a chapter's table names each unit as its card
 * does, with the id in the cell's tooltip, and a unit with no name shows its id as before. Names and lines are text
 * that editors change, so one carrying markup, a quote and a bracket code is shown as text. The server's side is in
 * server/__tests__/framvindaNames.test.js.
 */

const PLANTED = '9.1 <img src=x onerror="window.__ir28f = 1"> [[i:Gas]] "q" & co';

/** @param {string} moduleId @param {string|null} name */
const unit = (moduleId, name) => ({
  moduleId,
  name,
  hasFaithful: false,
  segmentCount: 10,
  segmentsEdited: 1,
  segmentsApproved: 1,
  segmentsHandled: 1,
  pending: 0,
  rejected: 1,
  discuss: 0,
  status: 'in-progress',
  reviewStatus: null,
});

const LINES = [PLANTED + ': 1 hafnað', 'Kafli 1, Inngangur: bíður yfirlestrar'];

const STUB = {
  book: 'efnafraedi-2e',
  summary: {
    totalModules: 2,
    modulesComplete: 0,
    modulesInProgress: 2,
    modulesNotStarted: 0,
    segmentsTotal: 20,
    segmentsEdited: 2,
    segmentsApproved: 2,
    segmentsHandled: 2,
    percentComplete: 10,
  },
  attention: { pendingReviews: 0, discussEdits: 0 },
  chapters: [
    {
      chapter: 1,
      modules: 2,
      segmentsTotal: 20,
      segmentsEdited: 2,
      segmentsApproved: 2,
      segmentsHandled: 2,
      percentComplete: 10,
      modulesComplete: 0,
      modulesInProgress: 2,
      modulesNotStarted: 0,
      needsAttention: LINES,
      moduleDetails: [unit('m1', PLANTED), unit('m2', null)],
    },
  ],
};

test.describe('IR-28: Framvinda names each unit', () => {
  test('the lines as they come, and the table by name, all as text', async ({ page }) => {
    await page.route('**/api/status/*/editorial-progress', (route) =>
      route.fulfill({ json: STUB })
    );
    await loginAs(page, 'admin');
    await page.goto('/progress');

    await expect(page.locator('#attention-list li')).toHaveText(LINES);
    await page.locator('#chapter-list .chapter-row[onclick="showChapterDetail(1)"]').click();
    const named = page.locator('#detail-modules-body td[title="m1"]');
    await expect(named).toHaveText(PLANTED);
    // Control: a unit with no name shows its id, as before.
    await expect(page.locator('#detail-modules-body td[title="m2"] code')).toHaveText('m2');
    await expect(page.locator('#attention-list img, #detail-modules-body img')).toHaveCount(0);
    expect(await page.evaluate(() => /** @type {any} */ (window).__ir28f)).toBeUndefined();
  });

  test('a chapter’s steps say "Vélþýðing", not "MT" (§C307 A5)', async ({ page }) => {
    await page.route('**/api/status/*/editorial-progress', (route) =>
      route.fulfill({ json: STUB })
    );
    await page.route('**/api/status/efnafraedi-2e/1', (route) =>
      route.fulfill({
        json: {
          stages: [
            { stage: 'mtOutput', complete: true },
            { stage: 'publication', mtPreview: { complete: true } },
          ],
        },
      })
    );
    await loginAs(page, 'admin');
    await page.goto('/progress');
    await page.locator('#chapter-list .chapter-row[onclick="showChapterDetail(1)"]').click();
    const steps = page.locator('#detail-pipeline .pipe-badge');
    await expect(steps.nth(1)).toHaveText('✓ Vélþýðing');
    await expect(steps.last()).toHaveText('✓ Vélþýðing birt');
    await expect(page.locator('#detail-pipeline')).not.toContainText(/\bMT\b/);
  });
});
