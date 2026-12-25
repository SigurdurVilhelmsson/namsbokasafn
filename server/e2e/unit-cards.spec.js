// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');

/**
 * IR-29 and §C307 A5's open word: a unit's card in the chapter's list is a button, so the keyboard reaches it and opens
 * it as a click does, and the machine translation's badge says so in Icelandic instead of "MT".
 *
 * Units are opened in the fixture book by the shared admin, as other specs do. Nothing is saved.
 */
const LIST = '/editor?book=__e2e-fixture__&chapter=1';

/** @param {import('@playwright/test').Page} page */
const cards = (page) => page.locator('#modules-container .module-card');
/** @param {import('@playwright/test').Page} page */
const rows = (page) => page.locator('#segments-body tr[data-segment-id]');

/** @param {import('@playwright/test').Page} page */
async function openList(page) {
  await loginAs(page, 'admin');
  await page.goto(LIST);
  await expect(cards(page).first()).toBeVisible({ timeout: 15000 });
}
/** The unit the keyboard is on, or null. @param {import('@playwright/test').Page} page */
const focusedUnit = (page) =>
  page.evaluate(
    () => document.activeElement?.closest('.module-card')?.getAttribute('data-module-id') ?? null
  );

test('Tab goes from the chapter box to each unit in turn, and the focus shows', async ({
  page,
}) => {
  await openList(page);
  const ids = await cards(page).evaluateAll((els) =>
    els.map((el) => el.getAttribute('data-module-id'))
  );
  expect(ids.length).toBeGreaterThan(1); // control
  await page.locator('#chapter-select').focus();
  for (const id of ids) {
    await page.keyboard.press('Tab');
    expect(await focusedUnit(page)).toBe(id);
    const ring = await page.evaluate(() => {
      const s = getComputedStyle(/** @type {Element} */ (document.activeElement));
      return [s.outlineStyle, parseFloat(s.outlineWidth)];
    });
    expect(ring[0]).toBe('solid');
    expect(ring[1]).toBeGreaterThanOrEqual(2);
  }
});

for (const key of ['Enter', 'Space']) {
  test(`${key} on a unit opens that unit, and no row's edit box with it`, async ({ page }) => {
    await openList(page);
    const card = cards(page).nth(1);
    const id = await card.getAttribute('data-module-id');
    await card.focus();
    await page.keyboard.press(key);
    await expect(rows(page).first()).toBeVisible({ timeout: 15000 });
    const first = await rows(page).first().getAttribute('data-segment-id');
    expect(first?.split(':')[0]).toBe(id);
    expect(new URL(page.url()).searchParams.get('module')).toBe(id);
    await expect(page.locator('#segments-body .edit-panel.active')).toHaveCount(0);
  });
}

test('a card is a button named by its unit, holding only what a button may hold', async ({
  page,
}) => {
  await openList(page);
  const card = cards(page).first();
  const name = (await card.locator('strong').textContent())?.trim() ?? '';
  expect(name).not.toBe('');
  const button = page.locator('#modules-container').getByRole('button', { name }).first();
  await expect(button).toBeVisible();
  // It must not send a form, and a block element inside a button is not valid HTML.
  expect(await cards(page).evaluateAll((els) => els.map((el) => el.getAttribute('type')))).toEqual(
    Array(await cards(page).count()).fill('button')
  );
  await expect(
    page.locator('.module-card :is(div, p, ul, table, h1, h2, h3, a, button)')
  ).toHaveCount(0);
});

test('the cards look as they did: full width, the name at the left, the badges at the right', async ({
  page,
}) => {
  await openList(page);
  const card = cards(page).first();
  const box = async (/** @type {import('@playwright/test').Locator} */ l) =>
    /** @type {{x: number, width: number}} */ (await l.boundingBox());
  const [list, one, name, badges] = [
    await box(page.locator('#modules-container')),
    await box(card),
    await box(card.locator('strong')),
    await box(card.locator('.module-badges')),
  ];
  expect(Math.abs(one.width - list.width)).toBeLessThan(2);
  expect(name.x - one.x).toBeLessThan(40);
  expect(one.x + one.width - (badges.x + badges.width)).toBeLessThan(40);
  const looks = await card.evaluate((el) => {
    const [c, b] = [getComputedStyle(el), getComputedStyle(document.body)];
    return { font: c.fontFamily === b.fontFamily, colour: c.color === b.color, align: c.textAlign };
  });
  expect(looks).toEqual({
    font: true,
    colour: true,
    align: expect.stringMatching(/^(left|start)$/),
  });
});

test('at 390 px the badges stand clear of the name and the count, inside the card', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openList(page);
  // The widest card there is: every badge at once, on a long name.
  const apart = await cards(page)
    .first()
    .evaluate((el) => {
      /** @type {HTMLElement} */ (el.querySelector('strong')).textContent =
        '10.4 Fasarit og yfirborðsspenna';
      /** @type {HTMLElement} */ (el.querySelector('.module-badges')).innerHTML = [
        'EN',
        'Upphafstexti',
        'Ritstýrt',
        'Staðfært',
        '⚠ 12',
      ]
        .map((t) => `<span class="module-badge en">${t}</span>`)
        .join('');
      const box = (/** @type {Element} */ e) => e.getBoundingClientRect();
      const name = box(/** @type {Element} */ (el.querySelector('.module-card-name')));
      const own = box(el);
      return [...el.querySelectorAll('.module-badge')].map((e) => {
        const b = box(e);
        const clear = b.left >= name.right || b.top >= name.bottom;
        return clear && b.right <= own.right && b.bottom <= own.bottom;
      });
    });
  expect(apart).toEqual([true, true, true, true, true]);
});

test('the machine translation’s badge says "Vélþýðing"', async ({ page }) => {
  await openList(page);
  const badge = page.locator('.module-card .module-badge.mt');
  expect(await badge.count()).toBeGreaterThan(0);
  await expect(badge.first()).toHaveText('Vélþýðing');
  expect(await page.locator('#modules-container').innerText()).not.toMatch(/\bMT\b/);
});

// The unit itself says "Upphafstexti, yfirfarinn af gervigreind" (fable-flag.spec.js). The list opens no unit.
test('in chemistry the badge says "Upphafstexti", the word the open unit uses ([USER] 2026-12-25)', async ({
  page,
}) => {
  await loginAs(page, 'admin');
  await page.goto('/editor?book=efnafraedi-2e&chapter=2');
  await expect(cards(page).first()).toBeVisible({ timeout: 15000 });
  const count = await cards(page).count();
  expect(count).toBeGreaterThan(1); // control
  await expect(page.locator('.module-card .module-badge.mt')).toHaveText(
    Array(count).fill('Upphafstexti')
  );
  await expect(page.locator('#modules-container')).not.toContainText('Vélþýðing');
});
