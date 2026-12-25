// @ts-check
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');

const UI = new Function(
  `${fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'ui-strings.js'), 'utf8')}; return UI;`
)();

/**
 * §C307 A2, the points [USER] ruled on 2026-12-25 (register, W6): a repeated error flashes, a save that is tried again
 * leaves its message to the queue's own notice, errors go when another unit is opened, and an error interrupts a screen
 * reader. That errors are shown in the page at all is a2-errors-in-page.spec.js's.
 *
 * READ-ONLY: two units of the fixture book, opened as an admin; every write is answered here.
 */
const BOOK = '__e2e-fixture__';
const UNIT = 'm68664';
const OTHER = 'm68663';
const ADMIN = { id: 88742, username: 'e2e-a2b-admin' };
/** @param {string} id */
const apiOf = (id) => `/api/segment-editor/${BOOK}/1/${id}`;
const RETRYING = 'Vista mistókst — reyni aftur...';

/** @typedef {import('@playwright/test').Page} Page */
/** @param {Page} page */
const errors = (page) => page.locator('#toast-container .toast-error');
/** @param {Page} page */
const lastingErrors = (page) => page.locator('#toast-container .toast-error.toast-lasting');
/** @param {Page} page */
const rows = (page) => page.locator('#segments-body tr[data-segment-id]');
/** @param {Page} page @param {string} id */
const card = (page, id) => page.locator(`.module-card[data-module-id="${id}"]`);

/** @param {Page} page @param {string} [id] */
async function openUnit(page, id = UNIT) {
  await page.goto(`/editor?book=${BOOK}&chapter=1&module=${id}`);
  await expect(rows(page).first()).toBeVisible({ timeout: 15000 });
}

/**
 * Answer the unit's writes to `suffix` with each of `answers` in turn, and the last one from then on.
 * @param {Page} page @param {string} suffix @param {{status: number, json: object}[]} answers
 */
async function answerWrites(page, suffix, answers) {
  const sent = { count: 0 };
  await page.route(
    (url) => url.pathname === apiOf(UNIT) + suffix,
    (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const answer = answers[Math.min(sent.count, answers.length - 1)];
      sent.count += 1;
      return route.fulfill(answer);
    }
  );
  return sent;
}
const DOWN = { status: 500, json: { error: 'e2e' } };
const SAVED = { status: 200, json: { success: true } };

/** Change the text of the first row that can be edited and press Vista. @param {Page} page */
async function save(page) {
  const row = rows(page)
    .filter({ has: page.locator('.btn-edit') })
    .first();
  await pressInRow(row.locator('.btn-edit'));
  await row.locator('textarea[id^="textarea-"]').fill('e2e-a2b breyttur texti');
  await row.locator('.edit-controls .btn-primary').click();
}

/** Raise an error of the page's own: "Merkja sem lokið" with unsaved text. @param {Page} page */
async function raiseError(page) {
  if (!(await page.locator('#segments-body .edit-panel.active').count())) {
    const row = rows(page)
      .filter({ has: page.locator('.btn-edit') })
      .first();
    await pressInRow(row.locator('.btn-edit'));
    await row.locator('textarea[id^="textarea-"]').fill('e2e-a2b óvistað');
  }
  await page.locator('#btn-done').click();
  await expect(errors(page).filter({ hasText: UI.alert.doneUnsaved })).toHaveCount(1);
}

test.beforeEach(async ({ page }) => {
  await loginAs(page, 'admin', ADMIN.id, { username: ADMIN.username });
  // Leaving a unit with unsaved text asks first; every test here answers yes.
  page.on('dialog', (d) => d.accept().catch(() => {}));
});

test.describe('a save that is tried again', () => {
  test('says only that, and leaves no error behind when it lands', async ({ page }) => {
    await openUnit(page);
    const sent = await answerWrites(page, '/edit', [DOWN, SAVED]);
    await save(page);
    await expect(errors(page)).toHaveText([RETRYING]);
    await expect(page.locator('#toast-container .toast-success')).toBeVisible({ timeout: 10000 });
    expect(sent.count).toBe(2);
    await expect(lastingErrors(page)).toHaveCount(0);
  });

  test('so does a confirmation', async ({ page }) => {
    await openUnit(page);
    const sent = await answerWrites(page, '/accept', [DOWN, SAVED]);
    await pressInRow(page.locator('#segments-body .btn-accept[data-mode="single"]').first());
    await expect(errors(page)).toHaveText([RETRYING]);
    await expect(page.locator('#toast-container .toast-success')).toBeVisible({ timeout: 10000 });
    expect(sent.count).toBe(2);
    await expect(lastingErrors(page)).toHaveCount(0);
  });

  test('so does one whose unit is left while it is on its way', async ({ page }) => {
    await openUnit(page);
    /** @type {() => void} */
    let answer = () => {};
    const held = new Promise((r) => (answer = () => r(undefined)));
    await page.route(
      (url) => url.pathname === apiOf(UNIT) + '/edit',
      async (route) => {
        await held;
        return route.fulfill(DOWN);
      }
    );
    await save(page);
    await page.locator('#btn-back').click();
    await expect(page.locator('#editor-container')).toBeHidden();
    answer();
    await expect(errors(page)).toHaveText([RETRYING]);
  });

  test('one that finally fails leaves one lasting error', async ({ page }) => {
    await openUnit(page);
    const sent = await answerWrites(page, '/edit', [DOWN]);
    await save(page);
    await expect(lastingErrors(page)).toHaveText([/^Vista mistókst eftir 3 tilraunir/], {
      timeout: 25000,
    });
    expect(sent.count).toBe(4);
  });

  test('control: one the server refuses says so at once', async ({ page }) => {
    await openUnit(page);
    await answerWrites(page, '/edit', [{ status: 400, json: { message: 'e2e: hafnað.' } }]);
    await save(page);
    await expect(lastingErrors(page)).toHaveText([`${UI.common.errorSaving}e2e: hafnað.`]);
  });
});

test.describe('the same error again', () => {
  /** The notice's running animations. @param {Page} page */
  const running = (page) =>
    errors(page).evaluateAll((all) => all.map((n) => n.getAnimations().length));

  test('flashes, and the first one does not', async ({ page }) => {
    await openUnit(page);
    await raiseError(page);
    expect(await running(page)).toEqual([0]);
    const still = await errors(page).evaluate((n) => getComputedStyle(n).backgroundColor);
    await page.locator('#btn-done').click();
    await expect.poll(() => running(page)).toEqual([1]);
    // Another colour while it lasts, and then the notice looks as it did.
    const [start] = await errors(page).evaluateAll((all) =>
      all.map((n) => {
        const flash = n.getAnimations()[0];
        flash.pause();
        flash.currentTime = 0;
        const colour = getComputedStyle(n).backgroundColor;
        flash.finish();
        return colour;
      })
    );
    expect(start).not.toBe(still);
    expect(await errors(page).evaluate((n) => getComputedStyle(n).backgroundColor)).toBe(still);
  });

  test('another error does not make the first one flash', async ({ page }) => {
    await openUnit(page);
    await raiseError(page);
    await answerWrites(page, '/edit', [{ status: 400, json: { message: 'e2e: hafnað.' } }]);
    await page.locator('#segments-body .edit-panel.active .edit-controls .btn-primary').click();
    await expect(errors(page)).toHaveCount(2);
    expect(await running(page)).toEqual([0, 0]);
  });
});

test.describe('when another unit is opened', () => {
  test('the errors of the one before go', async ({ page }) => {
    await openUnit(page);
    await raiseError(page);
    await page.locator('#btn-back').click();
    await expect(errors(page)).toHaveCount(1); // the list alone clears nothing
    await card(page, OTHER).click();
    await expect(rows(page).first()).toBeVisible({ timeout: 15000 });
    await expect(errors(page)).toHaveCount(0);
  });

  test('control: they stay when the same unit is read again, or opened again', async ({ page }) => {
    await openUnit(page);
    await raiseError(page);
    const answered = page.waitForResponse((r) => new URL(r.url()).pathname === apiOf(UNIT));
    await page.evaluate((id) => /** @type {any} */ (window).loadModule(id, { force: true }), UNIT);
    await answered;
    await expect(rows(page).first()).toBeVisible();
    await expect(errors(page)).toHaveCount(1);
    await page.locator('#btn-back').click();
    await card(page, UNIT).click();
    await expect(rows(page).first()).toBeVisible({ timeout: 15000 });
    await expect(errors(page)).toHaveCount(1);
  });

  test('what was up before the page opened its first unit stays', async ({ page }) => {
    await page.goto(`/editor?book=${BOOK}&chapter=1`);
    await expect(card(page, UNIT)).toBeVisible({ timeout: 15000 });
    // As the queue does at load, when a text of a unit could not be saved (saveRetry.js, park).
    await page.evaluate(() =>
      /** @type {any} */ (window).saveRetry.showToast('e2e: textinn var geymdur.', 'error', true)
    );
    await card(page, UNIT).click();
    await expect(rows(page).first()).toBeVisible({ timeout: 15000 });
    await expect(errors(page)).toHaveText(['e2e: textinn var geymdur.']);
  });

  test('an error that comes while the next unit is on its way stays', async ({ page }) => {
    await openUnit(page);
    await raiseError(page);
    /** @type {() => void} */
    let answer = () => {};
    const held = new Promise((r) => (answer = () => r(undefined)));
    await page.route(
      (url) => url.pathname === apiOf(OTHER),
      async (route) => {
        await held;
        return route.fallback();
      }
    );
    await page.locator('#btn-back').click();
    const asked = page.waitForRequest((r) => new URL(r.url()).pathname === apiOf(OTHER));
    await card(page, OTHER).click();
    await asked;
    // As a save of the unit before does when its refusal is answered now.
    await page.evaluate(() =>
      /** @type {any} */ (window).saveRetry.showToast('e2e: vistun var hafnað.', 'error', true)
    );
    answer();
    await expect(rows(page).first()).toBeVisible({ timeout: 15000 });
    await expect(errors(page)).toHaveText(['e2e: vistun var hafnað.']);
  });

  test('a unit that could not be opened: its error goes once a unit opens', async ({ page }) => {
    let down = true;
    await page.route(
      (url) => url.pathname === apiOf(UNIT),
      (route) => (down ? route.fulfill(DOWN) : route.fallback())
    );
    await page.goto(`/editor?book=${BOOK}&chapter=1&module=${UNIT}`);
    await expect(errors(page)).toHaveText([`${UI.common.errorLoading}e2e`]);
    down = false;
    await card(page, UNIT).click();
    await expect(rows(page).first()).toBeVisible({ timeout: 15000 });
    await expect(errors(page)).toHaveCount(0);
  });
});

test('an error interrupts a screen reader; any other notice waits its turn', async ({ page }) => {
  await openUnit(page);
  await raiseError(page);
  await expect(errors(page)).toHaveAttribute('role', 'alert');
  await page.evaluate(() => /** @type {any} */ (window).saveRetry.showToast('e2e: fréttir'));
  const news = page.locator('#toast-container .toast-info');
  await expect(news).toBeVisible();
  expect(await news.getAttribute('role')).toBeNull();
  await expect(page.locator('#toast-container')).toHaveAttribute('role', 'status');
});
