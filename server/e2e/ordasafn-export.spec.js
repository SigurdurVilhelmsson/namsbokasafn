// @ts-check
const fs = require('node:fs');
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');

/**
 * §C313, question 1 ([USER] 2026-12-24: yes): the file "Flytja út CSV" saves holds the words of the list on the page.
 * What the server puts in it, and that nothing is cut off, is terminologyExportMatchesList.test.js's.
 */
const API = '/api/terminology';
const BOOK = 'efnafraedi-2e';

/** @param {import('@playwright/test').Page} page */
const words = (page) => page.locator('#terms-body .term-en');

test('before the first list has loaded, "Flytja út CSV" asks for what the filters say', async ({
  page,
}) => {
  await loginAs(page, 'editor');
  // The page loads its subjects before its first list, so the list waits for as long as they do.
  await page.route('**/api/terminology/subjects', () => {});
  let lists = 0;
  page.on('request', (r) => (lists += new URL(r.url()).pathname === API ? 1 : 0));
  await page.goto('/terminology');
  await page.fill('#search-input', 'carbon');
  const [request] = await Promise.all([
    page.waitForRequest((r) => new URL(r.url()).pathname === `${API}/export`),
    page.locator('.terms-header button', { hasText: 'Flytja út CSV' }).click(),
  ]);
  expect(lists).toBe(0); // control: there was no list to follow
  expect(new URL(request.url()).searchParams.get('q')).toBe('carbon');
});

/** The words in the file the button saves. None of this file's words holds a comma.
 * @param {import('@playwright/test').Page} page */
async function savedWords(page) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('.terms-header button', { hasText: 'Flytja út CSV' }).click(),
  ]);
  const rows = fs
    .readFileSync(await download.path(), 'utf8')
    .trim()
    .split('\n')
    .slice(1);
  return [...new Set(rows.map((row) => row.split(',')[0]))];
}

test.describe('"Flytja út CSV" saves the words of the list', () => {
  /** @type {string} */
  let word;
  /** @type {number[]} */
  let created;

  test.beforeEach(async ({ page }) => {
    word = `e2e-c313-export-${Date.now()}`;
    created = [];
    await loginAs(page, 'admin');
    for (const subject of ['chemistry', 'physics', 'biology', 'mathematics']) {
      const res = await page.request.post(API, {
        data: { english: `${word} ${subject}`, icelandic: 'orð', subjects: [subject] },
      });
      expect(res.status()).toBe(201);
      created.push((await res.json()).term.id);
    }
    // The book was chosen on an earlier page: nobody touches the filter here.
    await page.addInitScript((slug) => localStorage.setItem('selectedBook', slug), BOOK);
    await page.goto('/terminology');
    await expect(page.locator('#filter-book')).toHaveValue(BOOK);
    await page.waitForLoadState('networkidle');
    await page.fill('#search-input', word);
    await page.press('#search-input', 'Enter');
    await expect(words(page)).toHaveText([
      `${word} biology`,
      `${word} chemistry`,
      `${word} physics`,
    ]);
  });

  test.afterEach(async ({ page }) => {
    for (const id of created) await page.request.delete(`${API}/${id}`);
  });

  test('with a book chosen', async ({ page }) => {
    expect(await savedWords(page)).toEqual(await words(page).allTextContents());
  });

  test('and not those of a text that was typed but not searched for', async ({ page }) => {
    await page.fill('#search-input', `${word} chemistry`);
    await expect(words(page)).toHaveCount(3); // control: the list has not changed
    expect(await savedWords(page)).toEqual(await words(page).allTextContents());
  });
});
