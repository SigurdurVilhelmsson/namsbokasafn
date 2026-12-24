// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');

/**
 * §C313: two ways Orðasafn's search said "Engin orð fundust." about a word that was there.
 *
 * 1. A new search, or a changed filter, kept the page number of the list before it (TE-08 of the 2026-11-13
 *    interface audit).
 * 2. With a book chosen, the search covered the book's own subject and not the others its hints use. The page
 *    chooses the last book by itself, so this happened without anybody touching the filter.
 */
const API = '/api/terminology';
const BOOK = 'efnafraedi-2e';

/** @param {import('@playwright/test').Page} page */
const words = (page) => page.locator('#terms-body .term-en');

test.describe('a new list starts on page 1', () => {
  const LISTED = Array.from({ length: 60 }, (_, i) => `listed ${String(i + 1).padStart(2, '0')}`);
  const WANTED = 'wanted word';

  // The list is answered here, by text, limit and offset as the server answers it. Sixty words in the shared
  // database would move the counts terminology.spec.js reads while this file runs beside it.
  test.beforeEach(async ({ page }) => {
    await page.route(
      (url) => url.pathname === API,
      (route) => {
        const params = new URL(route.request().url()).searchParams;
        const limit = Number(params.get('limit'));
        const offset = Number(params.get('offset'));
        const all = [...LISTED, WANTED].filter((w) => w.includes(params.get('q') || ''));
        const terms = all.slice(offset, offset + limit).map((english, i) => ({
          id: offset + i + 1,
          english,
          translations: [
            { icelandic: 'orð', status: 'approved', source: 'manual', subjects: ['chemistry'] },
          ],
        }));
        return route.fulfill({
          json: { terms, pagination: { total: all.length, limit, offset, hasMore: false } },
        });
      }
    );
    await loginAs(page, 'editor');
    await page.goto('/terminology');
    await expect(words(page).first()).toHaveText('listed 01');
    // The page loads its list twice, once for the remembered book: wait for both before leaving page 1.
    await page.waitForLoadState('networkidle');
    await page.locator('.pagination-btn', { hasText: /^2$/ }).click();
    await expect(words(page).first()).toHaveText('listed 51');
  });

  test('control: the page buttons still turn the page', async ({ page }) => {
    await expect(page.locator('.pagination-btn.active')).toHaveText('2');
    await page.locator('.pagination-btn', { hasText: /^1$/ }).click();
    await expect(words(page).first()).toHaveText('listed 01');
  });

  test('turning the page does not search for a text that was typed and not searched for', async ({
    page,
  }) => {
    await page.fill('#search-input', WANTED);
    await page.locator('.pagination-btn', { hasText: /^1$/ }).click();
    await expect(words(page).first()).toHaveText('listed 01');
    await expect(page.locator('.pagination-btn')).not.toHaveCount(0); // the list still has its two pages
  });

  test('"Leita" finds the word from page 2', async ({ page }) => {
    await page.fill('#search-input', WANTED);
    await page.locator('.search-row').getByRole('button', { name: 'Leita' }).click();
    await expect(words(page)).toHaveText([WANTED]);
  });

  test('Enter finds the word from page 2', async ({ page }) => {
    await page.fill('#search-input', WANTED);
    await page.press('#search-input', 'Enter');
    await expect(words(page)).toHaveText([WANTED]);
  });

  for (const [filter, value] of [
    ['book', BOOK],
    ['subject', 'physics'],
    ['status', 'approved'],
    ['source', 'manual'],
  ]) {
    test(`changing the ${filter} filter goes back to page 1`, async ({ page }) => {
      await page.selectOption(`#filter-${filter}`, value);
      await expect(words(page).first()).toHaveText('listed 01');
      await expect(page.locator('.pagination-btn.active')).toHaveText('1');
    });
  }
});

test('with a book chosen, the search covers every subject its hints use', async ({ page }) => {
  const word = `e2e-c313-${Date.now()}`;
  /** @type {number[]} */
  const created = [];
  await loginAs(page, 'admin');
  try {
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
    // Mathematics is no subject of chemistry's hints (lib/domains.js), so that word stays out.
    await expect(words(page)).toHaveText([
      `${word} biology`,
      `${word} chemistry`,
      `${word} physics`,
    ]);

    // Control: a chosen subject still beats the book.
    await page.selectOption('#filter-subject', 'chemistry');
    await expect(words(page)).toHaveText([`${word} chemistry`]);
  } finally {
    for (const id of created) await page.request.delete(`${API}/${id}`);
  }
});
