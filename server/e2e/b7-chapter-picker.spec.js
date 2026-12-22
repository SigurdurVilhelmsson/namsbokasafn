// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');

/**
 * §C307 B7: the editor's picker shows the chapters assigned to the reader as cards first, and every chapter under
 * "Allir kaflar". A card is a link to its chapter's units.
 *
 * READ-ONLY: no unit is opened, so nothing is recorded. The seeded editor is front-page.spec.js's, who holds
 * efnafraedi-2e chapter 5 and only reads.
 */
const BOOK = 'efnafraedi-2e';
const FIXTURE = '__e2e-fixture__';
const HEIM_EDITOR = 90301;

/** @param {import('@playwright/test').Page} page */
const cards = (page) => page.locator('#my-chapters a.chapter-card');
/** @param {import('@playwright/test').Page} page */
const units = (page) => page.locator('#modules-list .module-card');
/** @param {import('@playwright/test').Page} page @param {string} text */
const heading = (page, text) => page.getByRole('heading', { name: text, exact: true });

/** Sign in as someone holding these chapters, as Heim's list names them. @param {import('@playwright/test').Page} page @param {[string, number][]} held */
async function signInHolding(page, held) {
  await loginAs(page, 'admin');
  await page.route('**/api/my-work/chapters', (route) =>
    route.fulfill({
      json: {
        chapters: held.map(([book, chapter]) => ({
          book,
          bookLabel: `Bók ${book}`,
          chapter,
          editorUrl: `/editor?book=${encodeURIComponent(book)}&chapter=${chapter}`,
        })),
      },
    })
  );
}
/** The names the chapter box gives its chapters. @param {import('@playwright/test').Page} page */
const boxNames = (page) =>
  page
    .locator('#chapter-select option')
    .evaluateAll((os) =>
      os
        .filter((o) => /** @type {HTMLOptionElement} */ (o).value)
        .map((o) => [Number(/** @type {HTMLOptionElement} */ (o).value), o.textContent])
    );

test('an editor sees their own chapter first, and it lists its units', async ({ page }) => {
  await loginAs(page, 'editor', HEIM_EDITOR, { username: 'e2e-heim-editor' });
  await page.goto('/editor');
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page)).toContainText('Kafli 5 — ');
  await cards(page).click();
  await expect(units(page).first()).toBeVisible({ timeout: 10000 });
  await expect(page.locator('#book-select')).toHaveValue(BOOK);
  await expect(page.locator('#chapter-select')).toHaveValue('5');
  await expect(page.locator('#editor-container')).toBeHidden(); // it opens no unit
  await expect(cards(page)).toHaveAttribute('aria-current', 'true');
});

test('the cards stand above "Allir kaflar", whose box still holds every chapter', async ({
  page,
}) => {
  await signInHolding(page, [
    [BOOK, 9],
    [BOOK, 5],
  ]);
  await page.goto('/editor');
  await expect(cards(page)).toHaveCount(2);
  const top = async (/** @type {import('@playwright/test').Locator} */ l) =>
    /** @type {{y: number}} */ (await l.boundingBox()).y;
  const order = [
    await top(heading(page, 'Kaflarnir þínir')),
    await top(cards(page).first()),
    await top(heading(page, 'Allir kaflar')),
    await top(page.locator('#chapter-select')),
  ];
  expect(order).toEqual([...order].sort((a, b) => a - b));
  await expect(page.locator('#book-select')).toBeVisible();
  await page.locator('#book-select').selectOption(BOOK);
  await expect(page.locator('#chapter-select option[value="5"]')).toHaveCount(1);
  await expect(page.locator('#chapter-select option[value="6"]')).toHaveCount(1);
});

test('a card has the name and the place the box gives its chapter, the appendices last', async ({
  page,
}) => {
  await signInHolding(page, [
    [BOOK, -1],
    [BOOK, 5],
    [BOOK, 9],
  ]); // the order the server answers in
  await page.goto(`/editor?book=${BOOK}&chapter=9`);
  await expect(units(page).first()).toBeVisible({ timeout: 10000 });
  const box = (await boxNames(page)).filter(([n]) => [-1, 5, 9].includes(Number(n)));
  expect(box).toHaveLength(3);
  await expect(cards(page).locator('.chapter-card-name')).toHaveText(
    box.map(([, name]) => String(name))
  );
  await expect(cards(page).locator('.chapter-card-name').last()).toHaveText(/^Viðauk/);
});

test('no chapter assigned: the picker is as it was, with no empty section', async ({ page }) => {
  await signInHolding(page, []);
  const answered = page.waitForResponse('**/api/my-work/chapters');
  await page.goto('/editor');
  await answered;
  await page.locator('#book-select').selectOption(BOOK);
  await expect(page.locator('#chapter-select option[value="5"]')).toHaveCount(1);
  await page.locator('#chapter-select').selectOption('5');
  await expect(units(page).first()).toBeVisible({ timeout: 10000 });
  await expect(heading(page, 'Kaflarnir þínir')).toBeHidden();
  await expect(heading(page, 'Allir kaflar')).toBeHidden();
});

test('a list that cannot be read leaves the boxes working', async ({ page }) => {
  await loginAs(page, 'admin');
  await page.route('**/api/my-work/chapters', (r) =>
    r.fulfill({ status: 500, json: { error: 'x' } })
  );
  const answered = page.waitForResponse('**/api/my-work/chapters');
  await page.goto('/editor');
  await answered;
  await page.locator('#book-select').selectOption(BOOK);
  await page.locator('#chapter-select').selectOption('5');
  await expect(units(page).first()).toBeVisible({ timeout: 10000 });
  await expect(heading(page, 'Kaflarnir þínir')).toBeHidden();
});

test('the cards do not depend on the book in the box, and each names its own', async ({ page }) => {
  await signInHolding(page, [
    [FIXTURE, 1],
    [BOOK, 5],
  ]);
  await page.addInitScript((b) => localStorage.setItem('selectedBook', b), BOOK);
  await page.goto('/editor');
  await expect(cards(page)).toHaveCount(2);
  await expect(page.locator('#book-select')).toHaveValue(BOOK);
  const other = cards(page).filter({ hasText: `Bók ${FIXTURE}` });
  await other.click();
  await expect(units(page).first()).toBeVisible({ timeout: 10000 });
  await expect(page.locator('#book-select')).toHaveValue(FIXTURE);
  await expect(page.locator('#chapter-select')).toHaveValue('1');
});

test('a chapter its book does not offer gets no card', async ({ page }) => {
  await signInHolding(page, [
    [BOOK, 0],
    [BOOK, 5],
    [BOOK, 98],
  ]);
  await page.goto('/editor');
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page)).toContainText('Kafli 5');
});

test('the mark follows the chapter whose units are listed', async ({ page }) => {
  await signInHolding(page, [
    [BOOK, 5],
    [BOOK, 9],
  ]);
  await page.goto(`/editor?book=${BOOK}&chapter=5`);
  const marked = page.locator('#my-chapters a[aria-current="true"]');
  await expect(marked).toContainText('Kafli 5');
  await page.locator('#chapter-select').selectOption('9');
  await expect(marked).toContainText('Kafli 9');
  await page.locator('#book-select').selectOption(FIXTURE); // another book: no chapter is listed
  await expect(units(page).first()).toBeHidden();
  await expect(marked).toHaveCount(0);
  await page.locator('#book-select').selectOption(BOOK);
  await expect(page.locator('#chapter-select option[value="6"]')).toHaveCount(1);
  await page.locator('#chapter-select').selectOption('6');
  await expect(units(page).first()).toBeVisible({ timeout: 10000 });
  await expect(marked).toHaveCount(0);
});

test("a card keeps Yfirlestrar's view", async ({ page }) => {
  await signInHolding(page, [[BOOK, 5]]);
  await page.goto('/editor?view=reviews');
  await cards(page).click();
  await expect(units(page).first()).toBeVisible({ timeout: 10000 });
  await expect(page.locator('#review-mode-banner')).toBeVisible();
  await expect(page.locator('#filter-status')).toHaveValue('pending');
});

test('at 390 px the cards fit, one under the other', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInHolding(page, [
    [BOOK, 5],
    [BOOK, 9],
  ]);
  await page.goto('/editor');
  await expect(cards(page)).toHaveCount(2);
  const [a, b] = [await cards(page).nth(0).boundingBox(), await cards(page).nth(1).boundingBox()];
  expect(/** @type {any} */ (b).y).toBeGreaterThan(/** @type {any} */ (a).y);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  ).toBeLessThanOrEqual(0);
});
