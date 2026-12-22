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

test('a book that cannot be read takes no card but its own away', async ({ page }) => {
  await signInHolding(page, [
    ['engin-slik-bok', 1],
    [BOOK, 5],
  ]);
  await page.goto('/editor');
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page)).toContainText('Kafli 5');
});

test.describe('the units do not move once they can be pressed', () => {
  // A press meant for one unit would open another, and an opening is recorded.
  /** Hold the answer about the reader's chapters back until told. @param {import('@playwright/test').Page} page */
  async function holdAnswer(page) {
    await signInHolding(page, [
      [BOOK, 5],
      [BOOK, 9],
    ]);
    /** @type {() => void} */
    let release = () => {};
    const held = new Promise((r) => (release = () => r(undefined)));
    await page.route('**/api/my-work/chapters', async (route) => {
      await held;
      await route.fallback();
    });
    return release;
  }
  const topOfUnits = async (/** @type {import('@playwright/test').Page} */ page) =>
    /** @type {{y: number}} */ (await units(page).first().boundingBox()).y;
  /** The answer has come and the page has had time to act on it. @param {import('@playwright/test').Page} page @param {() => void} release */
  async function answer(page, release) {
    const answered = page.waitForResponse('**/api/my-work/chapters');
    release();
    await answered;
    await expect(page.locator('#my-chapter-cards a')).toHaveCount(2);
    await page.waitForTimeout(200);
  }

  test('a late answer to a link shows its cards at the next choice', async ({ page }) => {
    const release = await holdAnswer(page);
    await page.goto(`/editor?book=${BOOK}&chapter=5`);
    await expect(units(page).first()).toBeVisible({ timeout: 10000 }); // it does not wait for ever
    const before = await topOfUnits(page);
    await answer(page, release);
    expect(await topOfUnits(page)).toBe(before);
    await page.locator('#chapter-select').selectOption('9');
    await expect(cards(page).first()).toBeVisible();
    await expect(cards(page).nth(1)).toHaveAttribute('aria-current', 'true');
  });

  test('nor when the chapter was chosen in the box', async ({ page }) => {
    const release = await holdAnswer(page);
    await page.goto('/editor');
    await page.locator('#book-select').selectOption(BOOK);
    await page.locator('#chapter-select').selectOption('5');
    await expect(units(page).first()).toBeVisible({ timeout: 10000 });
    const before = await topOfUnits(page);
    await answer(page, release);
    expect(await topOfUnits(page)).toBe(before);
  });

  test("nor do the units in Yfirlestrar's list", async ({ page }) => {
    const release = await holdAnswer(page);
    await page.route('**/api/segment-editor/review-list', (r) =>
      r.fulfill({
        json: {
          modules: [
            {
              bookLabel: 'Efnafræði 2e',
              chapter: 5,
              moduleId: 'm68724',
              name: '5.1 Prófun',
              pendingCount: 1,
              oldestAt: '2026-12-22 10:00:00',
              url: '/editor',
            },
          ],
        },
      })
    );
    await page.goto('/editor?view=reviews');
    const link = page.locator('#review-list a');
    await expect(link).toBeVisible({ timeout: 10000 });
    const before = await link.boundingBox();
    await answer(page, release);
    expect(await link.boundingBox()).toEqual(before);
  });

  test('an answer half a second late comes before the units', async ({ page }) => {
    await signInHolding(page, [
      [BOOK, 5],
      [BOOK, 9],
    ]);
    await page.route('**/api/my-work/chapters', async (route) => {
      await new Promise((r) => setTimeout(r, 500)); // from the request, so a slow page load does not hide it
      await route.fallback();
    });
    await page.goto(`/editor?book=${BOOK}&chapter=5`);
    await expect(units(page).first()).toBeVisible({ timeout: 10000 });
    expect(await cards(page).first().isVisible()).toBe(true);
  });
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
