// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');

/**
 * Two quick choices in the chapter box: the list below it is the second chapter's, whichever answer comes last. The
 * chapter box has had this guard since IR-26 (chapter-box-once.spec.js); the unit list had none, so a slow first answer
 * put the first chapter's units under the second one's name (found with §C307 B7). Reads only; opens no unit.
 */
const BOOK = 'efnafraedi-2e';

/** @param {import('@playwright/test').Page} page */
const unitIds = (page) =>
  page
    .locator('#modules-container .module-card')
    .evaluateAll((cards) => cards.map((c) => /** @type {HTMLElement} */ (c).dataset.moduleId));

/**
 * Open the picker on BOOK, with chapter 5's unit list held until release() is called.
 * @param {import('@playwright/test').Page} page
 * @param {(route: import('@playwright/test').Route) => Promise<void>} answer - how the held request is answered
 */
async function openWithChapter5Held(page, answer) {
  await loginAs(page, 'admin');
  /** @type {() => void} */
  let release = () => {};
  const released = new Promise((resolve) => (release = () => resolve(undefined)));
  let asked = 0;
  await page.route(`**/api/segment-editor/${BOOK}/5`, async (route) => {
    asked++;
    await released;
    await answer(route);
  });
  await page.goto('/editor');
  await page.locator('#book-select').selectOption(BOOK);
  await expect(page.locator('#chapter-select option[value="6"]')).toHaveCount(1);
  return { release: () => release(), asked: () => asked };
}

test('the units listed are those of the chapter chosen last', async ({ page }) => {
  const held = await openWithChapter5Held(page, (route) => route.continue());
  const box = page.locator('#chapter-select');
  await box.selectOption('5');
  await expect.poll(held.asked).toBe(1);
  const sixth = page.waitForResponse((r) => r.url().endsWith(`/${BOOK}/6`));
  await box.selectOption('6');
  const expected = (await (await sixth).json()).modules.map(
    (/** @type {{moduleId: string}} */ m) => m.moduleId
  );
  await expect.poll(() => unitIds(page)).toEqual(expected);
  const fifth = page.waitForResponse((r) => r.url().endsWith(`/${BOOK}/5`));
  held.release();
  // Control: the late answer arrived, and it holds other units.
  const late = (await (await fifth).json()).modules.map(
    (/** @type {{moduleId: string}} */ m) => m.moduleId
  );
  expect(late).not.toEqual(expected);
  await page.waitForTimeout(300); // the page reads the late answer
  expect(await unitIds(page)).toEqual(expected);
  await expect(box).toHaveValue('6');
});

test('a late failure of the first choice does not replace the second choice’s units', async ({
  page,
}) => {
  const held = await openWithChapter5Held(page, (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"stub"}' })
  );
  const box = page.locator('#chapter-select');
  await box.selectOption('5');
  await expect.poll(held.asked).toBe(1);
  await box.selectOption('6');
  await expect.poll(async () => (await unitIds(page)).length).toBeGreaterThan(0);
  const expected = await unitIds(page);
  const failed = page.waitForResponse((r) => r.status() === 500);
  held.release();
  await failed;
  await page.waitForTimeout(300);
  expect(await unitIds(page)).toEqual(expected);
});

test('one choice alone still shows its units, and its own failure', async ({ page }) => {
  const held = await openWithChapter5Held(page, (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"stub"}' })
  );
  await page.locator('#chapter-select').selectOption('6');
  await expect.poll(async () => (await unitIds(page)).length).toBeGreaterThan(0);
  held.release();
  await page.locator('#chapter-select').selectOption('5');
  await expect(page.locator('#modules-container')).toContainText('Villa: stub');
});
