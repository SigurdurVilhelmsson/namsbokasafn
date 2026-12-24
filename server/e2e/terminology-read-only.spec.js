/**
 * G1.17 ([USER] 2026-11-29, option A): Orðasafn is a lookup. Every write control on the page is hidden
 * for every role, a notice at the top says what each role can do and where book terms are decided, and
 * search and term details stay readable. Import stays, for head editors and admins (§C307 A7,
 * a7-glossary-buttons.spec.js), and so do the server routes (terminology.spec.js keeps driving them over
 * the API).
 *
 * This retires the UI flows glossary-dialog.spec.js drove: the term dialog's TE-01/TE-02/TE-04 and the
 * correction of a translation (docs/decisions/2026-11-14-glossary-translation-corrections.md).
 *
 * Each role proposes its own term, so every control that role used to see is in play: ✓ and the
 * correction for an admin and a head editor (the translation is unapproved), ⚑ for everyone (it is not
 * disputed), and for an editor the correction of their own proposal. The search result, the translation
 * and the admin's import button are the positive controls.
 */
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');

const API = '/api/terminology';
// Approved by [USER]: the last two sentences on 2026-11-29, the first on 2026-12-24 (§C307 A7). The first one of
// 2026-11-29 ("Þetta orðasafn er eingöngu til uppflettingar.") was not true of those who can import.
const NOTICE =
  'Þetta orðasafn er til uppflettingar: allir geta leitað í því og flutt hugtök út, en aðeins ' +
  'aðalritstjórar og stjórnendur geta flutt hugtök inn. Hugtök bókar ákveða aðalritstjórar í Orðasafni ' +
  'bókar. Spurningum um hugtök má beina til aðalritstjóra.';

const created = [];

test.afterEach(async ({ page }) => {
  await loginAs(page, 'admin');
  for (const id of created.splice(0)) {
    await page.request.delete(`${API}/${id}`).catch(() => {});
  }
});

for (const role of ['admin', 'head-editor', 'editor']) {
  test(`${role}: Orðasafn is read-only, says so, and still reads`, async ({ page }) => {
    await loginAs(page, role);
    const english = `e2e-ro-${role}-${Date.now()}`;
    const res = await page.request.post(API, { data: { english, icelandic: 'lesþýðing' } });
    expect(res.status()).toBe(201);
    const { term } = await res.json();
    created.push(term.id);

    // The hidden sections are not loaded either: the review queue and the mined candidates.
    const writeLoads = [];
    page.on('request', (r) => {
      if (/\/api\/terminology\/(review-queue|mined-candidates)/.test(r.url()))
        writeLoads.push(r.url());
    });

    await page.goto('/terminology');
    await expect(page.locator('#glossary-read-only-notice')).toHaveText(NOTICE);

    // Search still finds the term.
    await page.fill('#search-input', english);
    await page.click('.search-section .btn-primary');
    await expect(page.locator('.term-card', { hasText: english })).toBeVisible();

    // Choosing a book is what reloads the queue and the mined candidates when they are shown, so
    // this is the step that would fetch them if a section were shown in the script.
    await page.selectOption('#filter-book', 'efnafraedi-2e');

    // No write control on the page itself.
    await expect(
      page.locator('.search-row').getByRole('button', { name: 'Bæta við' })
    ).toBeHidden();
    for (const id of ['queue-section', 'mined-section', 'review-queue-alert']) {
      await expect(page.locator('#' + id)).toBeHidden();
    }

    // The term's details still read, and carry no control.
    await page.evaluate((id) => window.showTermDetail(id), term.id);
    await expect(page.locator('#detail-translations')).toContainText('lesþýðing');
    await expect(page.locator('#detail-translations button')).toHaveCount(0);
    for (const name of ['Bæta við þýðingu', 'Breyta flettiorði']) {
      await expect(page.locator('#detail-modal').getByRole('button', { name })).toBeHidden();
    }
    await expect(page.locator('#new-discussion')).toBeHidden();
    await expect(page.locator('#detail-modal .discussion-section')).toBeVisible();

    await page.waitForLoadState('networkidle');
    expect(writeLoads).toEqual([]);
  });
}

test('admin: the import tools are unchanged', async ({ page }) => {
  await loginAs(page, 'admin');
  await page.goto('/terminology');
  await expect(
    page.locator('.terms-header').getByRole('button', { name: 'Flytja inn' })
  ).toBeVisible();
});
