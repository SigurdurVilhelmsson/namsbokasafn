// @ts-check
/**
 * §C307 B2: the segment table has two columns, English and Icelandic. What the two dropped columns held (the row's
 * number, its type, its state and its buttons) stands under the text it belongs to, so the texts themselves start
 * level. Reads only: nothing is saved, accepted or reviewed.
 */
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');

/** @param {import('@playwright/test').Page} page */
async function openUnit(page) {
  await page.goto('/editor?book=efnafraedi-2e&chapter=1&module=m68667');
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.segment-row').nth(1)).toBeVisible({ timeout: 10000 });
}

test.beforeEach(async ({ page }) => {
  await loginAs(page, 'admin');
});

test('the table has two columns, English then Icelandic', async ({ page }) => {
  await openUnit(page);
  await expect(page.locator('.segments-table thead th')).toHaveText([/^Enska/, /^Íslenska/]);
  const cells = await page
    .locator('#segments-body tr.segment-row')
    .evaluateAll((rows) => [
      ...new Set(
        rows.map((r) =>
          [.../** @type {HTMLTableRowElement} */ (r).cells].map((c) => c.className).join('|')
        )
      ),
    ]);
  expect(cells).toEqual(['col-en|col-is']);
});

test('each row keeps its number, and its buttons and save mark stand in the Icelandic column', async ({
  page,
}) => {
  await openUnit(page);
  const rows = await page.locator('#segments-body tr.segment-row').evaluateAll((trs) =>
    trs.map((tr) => ({
      num: tr.querySelector('.col-en .seg-num')?.textContent?.trim(),
      edit: !!tr.querySelector('.col-is .row-actions .btn-edit'),
      mark: !!tr.querySelector('.col-is .row-actions .seg-save-ind'),
    }))
  );
  expect(rows.map((r) => r.num)).toEqual(rows.map((_, i) => String(i + 1)));
  expect(rows.filter((r) => !r.edit || !r.mark)).toEqual([]);
});

test('the two texts of every row start level', async ({ page }) => {
  await openUnit(page);
  const uneven = await page.locator('#segments-body tr.segment-row').evaluateAll((trs) =>
    trs
      .map((tr) => {
        const top = (/** @type {string} */ sel) =>
          /** @type {Element} */ (tr.querySelector(sel)).getBoundingClientRect().top;
        return Math.abs(top('.col-en .segment-content') - top('.col-is .segment-content'));
      })
      .filter((d) => d > 1)
  );
  expect(uneven).toEqual([]);
});

test('a title is drawn larger and heavier than a paragraph, in both columns', async ({ page }) => {
  await openUnit(page);
  const look = (/** @type {string} */ type, /** @type {string} */ col) =>
    page
      .locator(`#segments-body tr[data-segment-id*=":${type}:"] .${col} .segment-content`)
      .first()
      .evaluate((el) => {
        const cs = getComputedStyle(el);
        return { size: parseFloat(cs.fontSize), weight: Number(cs.fontWeight) };
      });
  for (const col of ['col-en', 'col-is']) {
    const title = await look('title', col);
    const para = await look('para', col);
    expect(title.size).toBeGreaterThan(para.size);
    expect(title.weight).toBeGreaterThan(para.weight);
  }
});

test('a paragraph carries no type label, a title carries an Icelandic one', async ({ page }) => {
  await openUnit(page);
  const label = (/** @type {string} */ type) =>
    page
      .locator(`#segments-body tr[data-segment-id*=":${type}:"]`)
      .first()
      .locator('.segment-type-badge');
  await expect(label('para')).toHaveCount(0);
  await expect(label('title')).toHaveText('Fyrirsögn');
});

for (const role of /** @type {const} */ (['admin', 'editor'])) {
  test(`at 390 px the page is no wider than the window (${role})`, async ({ page }) => {
    await page.context().clearCookies();
    await loginAs(page, role);
    await page.setViewportSize({ width: 390, height: 844 });
    await openUnit(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390
    );
    // The table scrolls inside a frame of its own, so the page's width says nothing about it: read the frame too.
    const frame = await page
      .locator('.editor-card .table-wrap')
      .evaluate((el) => ({ content: el.scrollWidth, room: el.clientWidth }));
    expect(frame.content).toBeLessThanOrEqual(frame.room);
    // Control: the bar's last button is drawn, inside the window.
    await expect(page.locator('#logout-btn')).toBeInViewport({ ratio: 1 });
  });
}
