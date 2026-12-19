// @ts-check
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');

/**
 * IR-26 (interface design three, §2 and §7): the chapter box lists the named book's chapters, each once. A link that
 * names a book starts three runs of the book box's change handler: bookSelector's own init, its second init in
 * autoLoadFromParams, and the dispatch after the value is set. Each run used to append its whole list after its wait,
 * so the box held the list three times (measured on production: 67 lines, 44 of them repeats); here the first two runs
 * even fetch another book, the one bookSelector picks before the link's book is set. Each /chapters answer is held, so
 * the runs overlap every time rather than only on a slow connection. Reads only; writes nothing.
 */
const UI = new Function(
  `${fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'ui-strings.js'), 'utf8')}; return UI;`
)();
const BOOK = 'efnafraedi-2e';
const CHAPTERS = '**/api/segment-editor/*/chapters';

/** @param {import('@playwright/test').Request} request */
const bookOf = (request) => new URL(request.url()).pathname.split('/').at(-2) || '';

/** @param {import('@playwright/test').Page} page */
const chapterValues = (page) =>
  page
    .locator('#chapter-select option')
    .evaluateAll((options) => options.map((o) => /** @type {HTMLOptionElement} */ (o).value));

test('a link that names a book lists the chapters of that book, each once', async ({ page }) => {
  await loginAs(page, 'editor');
  const seen = { books: /** @type {string[]} */ ([]), held: 0, answer: /** @type {any} */ (null) };
  await page.route(CHAPTERS, async (route) => {
    const book = bookOf(route.request());
    seen.books.push(book);
    seen.held++;
    try {
      const response = await route.fetch();
      if (book === BOOK) seen.answer = await response.json();
      await new Promise((resolve) => setTimeout(resolve, 400));
      await route.fulfill({ response });
    } finally {
      seen.held--;
    }
  });
  await page.goto(`/editor?book=${BOOK}&chapter=1`);
  await expect(page.locator('#chapter-select')).toHaveValue('1', { timeout: 10000 });
  await expect.poll(() => seen.held, { timeout: 10000 }).toBe(0);
  // Control: several runs overlapped, so a list appended by each would show.
  expect(seen.books.length).toBeGreaterThanOrEqual(2);
  const expected = [
    '',
    ...seen.answer.chapters.map((/** @type {any} */ ch) => String(ch.chapter ?? ch)),
  ];
  expect(await chapterValues(page)).toEqual(expected);
  // Control: the link still does its job.
  await expect(page.locator('#modules-list .module-card').first()).toBeVisible({ timeout: 10000 });
});

test('an older run whose request fails leaves the box to the run that is still loading', async ({
  page,
}) => {
  await loginAs(page, 'editor');
  let asked = 0;
  /** @type {() => void} */
  let release = () => {};
  const released = new Promise((resolve) => (release = () => resolve(undefined)));
  await page.route(CHAPTERS, async (route) => {
    const n = ++asked;
    if (n === 1) {
      // The oldest run fails, but only once the later runs have started and are waiting.
      await expect.poll(() => asked, { timeout: 5000 }).toBeGreaterThanOrEqual(3);
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":"stub"}',
      });
      return;
    }
    const response = await route.fetch();
    await released;
    await route.fulfill({ response });
  });
  const failed = page.waitForResponse((r) => r.url().endsWith('/chapters') && r.status() === 500);
  await page.goto(`/editor?book=${BOOK}&chapter=1`);
  await failed;
  await page.waitForTimeout(300); // the page reads the failed answer
  // The run that will fill the box is still waiting, so the box still says it is loading.
  await expect(page.locator('#chapter-select option').first()).toHaveText(UI.common.loadingChapter);
  release();
  await expect(page.locator('#chapter-select')).toHaveValue('1', { timeout: 10000 });
  const values = await chapterValues(page);
  expect(values).toEqual([...new Set(values)]);
});
