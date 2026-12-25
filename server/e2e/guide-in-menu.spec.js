// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');

/**
 * §C307 IR-23: "Leiðbeiningar" in the menu opens the editor guide's page in the public repository, in a new tab, so the
 * page the reader works on stays as it is. READ-ONLY, and no test asks the other site for anything.
 */
const GUIDE =
  'https://github.com/SigurdurVilhelmsson/namsbokasafn-efni/blob/main/docs/editor-guide/README.is.md';
/** @param {import('@playwright/test').Page} page */
const link = (page) => page.locator('#app-sidebar').getByRole('link', { name: 'Leiðbeiningar' });

for (const role of /** @type {const} */ (['viewer', 'editor', 'head-editor', 'admin'])) {
  test(`${role}: the menu has it`, async ({ page }) => {
    await loginAs(page, role);
    await page.goto('/profile');
    await expect(link(page)).toBeVisible();
    await expect(link(page)).toHaveAttribute('href', GUIDE);
  });
}

test('it opens beside the page, never in its place', async ({ page, context }) => {
  await context.route('https://github.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>guide</title>' })
  );
  await loginAs(page, 'editor');
  await page.goto('/');
  const [opened] = await Promise.all([context.waitForEvent('page'), link(page).click()]);
  await opened.waitForLoadState();
  expect(opened.url()).toBe(GUIDE);
  expect(await opened.evaluate(() => window.opener)).toBeNull();
  expect(new URL(page.url()).pathname).toBe('/');
});

test('someone signed out does not see it on the feedback page, which has the same menu', async ({
  page,
}) => {
  const answered = page.waitForResponse((r) => r.url().includes('/api/auth/'));
  await page.goto('/feedback');
  await answered;
  await expect(page.locator('#app-sidebar a[href="/feedback"]')).toBeVisible(); // control: the menu is drawn
  await expect(page.locator('#app-sidebar a[href="/login"]')).toBeVisible(); // control: signed out
  await expect(page.locator('#app-sidebar a[target="_blank"]')).toBeHidden();
});
