// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');

/**
 * IR-28, the names, on Heim (interface design three, build note 7): a row names its unit by the label that comes with it,
 * "9.1 Gasþrýstingur", "Kafli 9, Inngangur", and the chapter is written once. A row with no label reads as it did. A
 * label is text that editors change, so one that carries markup, a quote and a bracket code is shown as text, in the
 * detailed view too, where the unit used to be put into the page unescaped.
 */

const PLANTED = '9.1 <img src=x onerror="window.__ir28h = 1"> [[i:Gas]] "q" & co';

/** @param {Record<string, unknown>} over */
const row = (over) => ({
  id: 1,
  type: 'changes_requested',
  kind: 'rejected',
  book: '__e2e-fixture__',
  bookLabel: 'E2E Fixture',
  chapter: 9,
  section: 'm68748',
  reviewedBy: 'Yfirlesari',
  notes: 'Athugasemd',
  excerpt: 'Texti',
  editorUrl: '/editor?book=__e2e-fixture__&chapter=9&module=m68748',
  priority: 1,
  ...over,
});

test.describe('IR-28: Heim names a unit by its label', () => {
  test('the front card, the next rows and the answers', async ({ page }) => {
    await loginAs(page, 'editor');
    const first = row({ id: 1, label: 'Kafli 9, Inngangur' });
    const second = row({ id: 2, section: 'm68750', label: PLANTED });
    await page.route('**/api/my-work/today', async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({
        response,
        json: {
          ...body,
          currentTask: first,
          upNext: [second],
          allTasks: [first, second],
          needsAttention: [first, second],
          quickStats: { ...body.quickStats, totalTasks: 2, changesRequested: 2 },
          answers: [
            {
              id: 3,
              book: '__e2e-fixture__',
              bookLabel: 'E2E Fixture',
              chapter: 9,
              section: 'm68750',
              label: '9.1 Gasþrýstingur',
              excerpt: 'Svar',
              answeredBy: 'hofundur@skoli.example',
              editorUrl: '/editor?book=__e2e-fixture__&chapter=9&module=m68750',
            },
          ],
        },
      });
    });
    await page.goto('/');

    // The chapter once: the label carries it, so the page adds none.
    await expect(page.locator('#current-task-card .task-title')).toHaveText(
      'E2E Fixture - Kafli 9, Inngangur'
    );
    await expect(page.locator('#up-next-list .item-title')).toHaveText('E2E Fixture ' + PLANTED);
    await expect(page.locator('#answers-list .item-title')).toHaveText(
      'E2E Fixture 9.1 Gasþrýstingur'
    );
    await expect(page.locator('#up-next-list img')).toHaveCount(0);
    expect(await page.evaluate(() => /** @type {any} */ (window).__ir28h)).toBeUndefined();
  });

  test('the detailed view shows a label as text, and a row with none as before', async ({
    page,
  }) => {
    await loginAs(page, 'editor');
    await page.route('**/api/my-work', async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({
        response,
        json: {
          ...body,
          pendingSubmissions: [
            {
              book: '__e2e-fixture__',
              bookLabel: 'E2E Fixture',
              chapter: 9,
              section: 'm68750',
              label: PLANTED,
              submittedAt: '2026-12-01 10:00:00',
              daysPending: 0,
              editorUrl: '/editor?book=__e2e-fixture__&chapter=9&module=m68750',
            },
          ],
          changesRequested: [
            row({ id: 4, label: PLANTED }),
            // Control: no label, so the page names the unit as it always has.
            row({ id: 5, chapter: 1, section: 'm68664', label: null }),
          ],
          summary: { ...body.summary, pendingSubmissionsCount: 1, changesRequestedCount: 2 },
        },
      });
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'Nákvæmt yfirlit' }).click();

    await expect(page.locator('#submissions-list .section-label-text')).toHaveText(PLANTED);
    const changes = page.locator('#changes-list .section-label-text');
    await expect(changes).toHaveText([PLANTED, 'Kafli 1, hluti m68664']);
    await expect(page.locator('#submissions-list img, #changes-list img')).toHaveCount(0);
    expect(await page.evaluate(() => /** @type {any} */ (window).__ir28h)).toBeUndefined();
  });
});
