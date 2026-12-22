// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');

/**
 * IR-28, the names (interface design three, build note 7): one name for each unit. A card, Yfirlestrar and the unit's
 * own heading call a section "9.1 Gasþrýstingur", the server's name for it (lib/unitName); a card no longer prints
 * the word "intro", and the chapter metadata unit stays "Lýsigögn kafla".
 *
 * The first test reads chemistry chapter 9 as it is and only opens a unit, writing nothing. It pins no title: it
 * requires the card and the heading to agree. The others answer the lists with a planted name that carries markup,
 * a quote and a bracket code, and require it shown as text: titles are text that editors change.
 */

const BOOK = 'efnafraedi-2e';
const PLANTED = '9.1 <img src=x onerror="window.__ir28 = 1"> [[i:Gas]] "q" & co';

test.describe('IR-28: one name for each unit', () => {
  test("a card names its unit as the unit's heading does, with its number and no 'intro'", async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    await page.goto(`/editor?book=${BOOK}&chapter=9`);
    const card = page.locator('.module-card[data-module-id="m68750"] strong');
    await expect(card).toBeVisible({ timeout: 15000 });
    const name = ((await card.textContent()) || '').trim();
    expect(name.startsWith('9.1 ')).toBe(true);
    await expect(page.locator('.module-card[data-module-id="m68748"] strong')).not.toContainText(
      'intro'
    );
    // Control: the metadata unit's card keeps its label.
    await expect(page.locator('.module-card[data-module-id="chapter-metadata"] strong')).toHaveText(
      'Lýsigögn kafla'
    );

    await page.locator('.module-card[data-module-id="m68750"]').click();
    const heading = page.locator('#module-title');
    await expect(heading).toContainText(name, { timeout: 15000 });
    // The heading's own text; for an admin the unit id stands beside it in an element of its own.
    expect(await heading.evaluate((el) => el.firstChild && el.firstChild.textContent)).toBe(name);
  });

  test('a name with markup is shown as text on the cards', async ({ page }) => {
    await loginAs(page, 'admin');
    await page.route(`**/api/segment-editor/${BOOK}/9`, (route) =>
      route.fulfill({
        json: {
          book: BOOK,
          chapter: 9,
          modules: [{ moduleId: 'm68750', name: PLANTED, section: '9.1', hasEnSource: true }],
        },
      })
    );
    await page.goto(`/editor?book=${BOOK}&chapter=9`);
    await expect(page.locator('.module-card[data-module-id="m68750"] strong')).toHaveText(PLANTED, {
      timeout: 15000,
    });
    await expect(page.locator('.module-card img')).toHaveCount(0);
    expect(await page.evaluate(() => /** @type {any} */ (window).__ir28)).toBeUndefined();
  });

  test('a name with markup is shown as text in Yfirlestrar', async ({ page }) => {
    await loginAs(page, 'head-editor');
    await page.route('**/api/segment-editor/review-list', (route) =>
      route.fulfill({
        json: {
          modules: [
            {
              book: BOOK,
              bookLabel: 'Efnafræði',
              chapter: 9,
              moduleId: 'm68750',
              title: 'Titill',
              name: PLANTED,
              section: '9.1',
              pendingCount: 1,
              oldestAt: '2026-12-01 08:00:00',
              url: `/editor?book=${BOOK}&chapter=9&module=m68750&view=reviews`,
            },
          ],
        },
      })
    );
    await page.goto('/editor?view=reviews');
    const link = page.locator('#review-list tbody tr a');
    await expect(link).toHaveText(PLANTED, { timeout: 15000 });
    await expect(page.locator('#review-list img')).toHaveCount(0);
    expect(await page.evaluate(() => /** @type {any} */ (window).__ir28)).toBeUndefined();
  });
});
