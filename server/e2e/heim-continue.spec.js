// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');

/**
 * §C307 B7, Heim's half: "Halda áfram: Kafli X, N eftir" stands under the current task. Which chapter and which row the
 * server offers is server/__tests__/continueWork.test.js's; this file holds what the page shows, with the answer planted.
 *
 * READ-ONLY: the one unit opened is the fixture book's, by the shared admin.
 */
const HEIM_EDITOR = 90301;
const OFFER = {
  chapter: 9,
  left: 120,
  editorUrl: '/editor?book=efnafraedi-2e&chapter=9&module=m68750&segment=m68750%3Apara%3Ax',
};
const TASK = {
  id: 1,
  type: 'changes_requested',
  kind: 'rejected',
  book: 'efnafraedi-2e',
  bookLabel: 'Efnafræði 2e',
  chapter: 9,
  section: 'm68750',
  reviewedBy: 'Yfirlesari',
  editorUrl: '/editor',
};

/** Open Heim with these fields in place of the server's. @param {import('@playwright/test').Page} page @param {object} fields */
async function heimWith(page, fields) {
  await loginAs(page, 'editor', HEIM_EDITOR, { username: 'e2e-heim-editor' });
  await page.route('**/api/my-work/today', async (route) => {
    const body = await (await route.fetch()).json();
    await route.fulfill({ json: { ...body, ...fields } });
  });
  await page.goto('/');
  await expect(page.locator('#my-chapters-section')).toBeVisible();
}
/** @param {import('@playwright/test').Page} page */
const button = (page) => page.getByRole('link', { name: /^Halda áfram: / });

test('the button names the chapter and what is left, and leads to the row', async ({ page }) => {
  await heimWith(page, { continueWork: OFFER, currentTask: null });
  await expect(button(page)).toHaveText('Halda áfram: Kafli 9, 120 eftir');
  await expect(button(page)).toHaveAttribute('href', OFFER.editorUrl);
  await expect(button(page)).toHaveClass(/\bbtn-primary\b/);
});

test('the appendices are named without "Kafli"', async ({ page }) => {
  await heimWith(page, { continueWork: { ...OFFER, chapter: -1, left: 1 }, currentTask: null });
  await expect(button(page)).toHaveText('Halda áfram: Viðaukar, 1 eftir');
});

test('a row sent back comes first: the button stands below it, as the second choice', async ({
  page,
}) => {
  await heimWith(page, { continueWork: OFFER, currentTask: TASK });
  const answer = page.locator('#current-task-card .btn-primary');
  await expect(answer).toBeVisible();
  await expect(button(page)).toHaveClass(/\bbtn-secondary\b/);
  await expect(button(page)).not.toHaveClass(/\bbtn-primary\b/);
  const y = async (/** @type {import('@playwright/test').Locator} */ l) =>
    /** @type {{y: number}} */ (await l.boundingBox()).y;
  expect(await y(button(page))).toBeGreaterThan(await y(answer));
  expect(await y(button(page))).toBeLessThan(await y(page.locator('#my-chapters-section')));
});

for (const [what, fields] of /** @type {const} */ ([
  ['nothing to continue', { continueWork: null }],
  ['an answer without the field, from an older server', { continueWork: undefined }],
])) {
  test(`no button: ${what}`, async ({ page }) => {
    await heimWith(page, fields);
    await expect(button(page)).toHaveCount(0);
    await expect(page.locator('#continue-work')).toBeHidden(); // no empty row either
  });
}

test('an editor who has done nothing yet gets no button from the server itself', async ({
  page,
}) => {
  await loginAs(page, 'editor', HEIM_EDITOR, { username: 'e2e-heim-editor' });
  const answered = page.waitForResponse((r) => r.url().endsWith('/api/my-work/today'));
  await page.goto('/');
  expect((await (await answered).json()).continueWork).toBeNull();
  await expect(page.locator('#my-chapters-section')).toBeVisible();
  await expect(button(page)).toHaveCount(0);
});

test('a link of that form puts the reader at the row, with no edit box open', async ({ page }) => {
  await loginAs(page, 'admin');
  const unit = '/editor?book=__e2e-fixture__&chapter=1&module=m68664';
  await page.goto(unit);
  const rows = page.locator('#segments-body tr[data-segment-id]');
  await expect(rows.first()).toBeVisible({ timeout: 15000 });
  const third = /** @type {string} */ (await rows.nth(2).getAttribute('data-segment-id'));
  await page.goto(`${unit}&segment=${encodeURIComponent(third)}`);
  await expect(page.locator('#segments-body tr.kbd-cursor')).toHaveAttribute(
    'data-segment-id',
    third,
    { timeout: 15000 }
  );
  await expect(page.locator('#segments-body .edit-panel.active')).toHaveCount(0);
});
