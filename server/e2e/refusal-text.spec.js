// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');

/**
 * §C307 A2, item 7: a page shows a refusal in Icelandic. The whole chain, with no stub: the server's own guard refuses,
 * and the page's own fetchJson builds the text. Read-only: both requests are reads the server refuses.
 */
test('a page shows why the server refused, in Icelandic', async ({ page }) => {
  await loginAs(page, 'editor');
  await page.goto('/');
  /** @param {string} url */
  const refusal = (url) =>
    page.evaluate(
      (u) =>
        /** @type {any} */ (window).fetchJson(u).then(
          () => 'not refused',
          (/** @type {Error} */ e) => e.message
        ),
      url
    );
  expect(await refusal('/api/admin/users')).toBe('Þú þarft að vera stjórnandi til að gera þetta.');
  expect(await refusal('/api/activity?book=efnafraedi-2e')).toBe(
    'Þú þarft að vera aðalritstjóri til að gera þetta.'
  );
});
