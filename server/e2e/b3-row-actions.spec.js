// @ts-check
/**
 * §C307 B3: Staðfesta and Breyta show on the paragraph being worked on, with equal weight, and nowhere else.
 *
 * They are hidden, never left out: the keyboard path reads them from the row (acceptAtCursor, enterTargetRow). They
 * keep their space, so no row moves when they show. A hidden one cannot be clicked: a click on a blank place must
 * never record a confirmation. And every way to confirm still records the origin it did before (W4 (a)).
 *
 * Writes nothing to the server: every accept is a stub that records what the page sent.
 */
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');

const ACCEPT = '.btn-accept[data-mode="single"]';
const ROWS = '#segments-body tr.segment-row';

/** @param {import('@playwright/test').Page} page */
async function openUnit(page) {
  await page.goto('/editor?book=efnafraedi-2e&chapter=1&module=m68667');
  await page.waitForLoadState('networkidle');
  await expect(page.locator(ROWS).nth(1)).toBeVisible({ timeout: 10000 });
  await page.mouse.move(0, 0);
}

/**
 * The indexes of the rows whose confirm or edit button is drawn and visible.
 * @param {import('@playwright/test').Page} page
 */
const rowsShowingButtons = (page) =>
  page
    .locator(ROWS)
    .evaluateAll((rows) =>
      rows.flatMap((row, i) =>
        [...row.querySelectorAll('.btn-accept, .btn-edit')].some(
          (b) => getComputedStyle(b).visibility === 'visible'
        )
          ? [i]
          : []
      )
    );

/** @param {import('@playwright/test').Page} page */
const rowTops = (page) =>
  page
    .locator(ROWS)
    .evaluateAll((rows) => rows.map((r) => r.getBoundingClientRect().top + window.scrollY));

test.describe('B3: with a mouse and a keyboard', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'admin');
    await openUnit(page);
  });

  test('at rest every row has its buttons, and none shows them', async ({ page }) => {
    const total = await page.locator(ROWS).count();
    expect(await page.locator(`${ROWS} .btn-edit`).count()).toBe(total);
    expect(await page.locator(`${ROWS} ${ACCEPT}`).count()).toBeGreaterThan(0);
    await expect.poll(() => rowsShowingButtons(page)).toEqual([]);
  });

  test('the pointer on a row shows that row alone, and no row moves', async ({ page }) => {
    const before = await rowTops(page);
    await page.locator(ROWS).nth(2).hover();
    await expect.poll(() => rowsShowingButtons(page)).toEqual([2]);
    expect(await rowTops(page)).toEqual(before);
  });

  test('a hidden button is not under the pointer: a click there cannot confirm', async ({
    page,
  }) => {
    const hit = () =>
      page
        .locator(ROWS)
        .nth(2)
        .locator(ACCEPT)
        .evaluate((b) => {
          const r = b.getBoundingClientRect();
          const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return !!el && b.contains(el);
        });
    await page.locator(ROWS).nth(2).scrollIntoViewIfNeeded();
    await page
      .locator(ROWS)
      .nth(2)
      .evaluate((r) => r.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.mouse.move(0, 0);
    await expect.poll(hit).toBe(false);
    // Control: the same reading finds the button once the row shows it.
    await page.locator(ROWS).nth(2).hover();
    await expect.poll(hit).toBe(true);
  });

  test('the focus in a row shows its buttons, and Tab goes text, confirm, edit, next row', async ({
    page,
  }) => {
    const row = page.locator(ROWS).nth(2);
    await row.locator('.col-is .segment-content').focus();
    await expect.poll(() => rowsShowingButtons(page)).toEqual([2]);
    await page.keyboard.press('Tab');
    await expect(row.locator(ACCEPT)).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(row.locator('.btn-edit')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator(ROWS).nth(3).locator('.col-en .segment-content')).toBeFocused();
    await expect.poll(() => rowsShowingButtons(page)).toEqual([3]);
  });

  test('the buttons show in the step the focus arrives in, not after a transition', async ({
    page,
  }) => {
    const row = page.locator(ROWS).nth(2);
    const seen = await row.evaluate((tr) => {
      const confirm = /** @type {HTMLElement} */ (tr.querySelector('.btn-accept'));
      const before = getComputedStyle(confirm).visibility;
      /** @type {HTMLElement} */ (tr.querySelector('.col-is .segment-content')).focus();
      return [before, getComputedStyle(confirm).visibility];
    });
    expect(seen).toEqual(['hidden', 'visible']);
  });

  test('the highlighted row shows its buttons', async ({ page }) => {
    await page.keyboard.press('Control+Shift+Enter');
    await expect(page.locator(`${ROWS}.kbd-cursor`)).toHaveCount(1);
    const at = await page
      .locator(ROWS)
      .evaluateAll((rows) => rows.findIndex((r) => r.classList.contains('kbd-cursor')));
    await expect.poll(() => rowsShowingButtons(page)).toEqual([at]);
    // The mark that says which row the key confirms next: on that row, and on no other.
    const marked = await page.locator(ROWS).evaluateAll((rows) =>
      rows.flatMap((r, i) => {
        const c = getComputedStyle(r);
        return c.outlineStyle === 'solid' && parseFloat(c.outlineWidth) === 2 ? [i] : [];
      })
    );
    expect(marked).toEqual([at]);
  });

  test('a row open for editing shows its buttons with the pointer elsewhere', async ({ page }) => {
    await pressInRow(page.locator(ROWS).nth(2).locator('.btn-edit'));
    await expect(page.locator(ROWS).nth(2).locator('.edit-panel.active')).toHaveCount(1);
    await page.evaluate(() => /** @type {HTMLElement} */ (document.activeElement).blur());
    await page.mouse.move(0, 0);
    await expect.poll(() => rowsShowingButtons(page)).toEqual([2]);
  });

  test('confirm and edit have the same weight', async ({ page }) => {
    const row = page.locator(ROWS).nth(2);
    await row.locator('.col-is .segment-content').focus(); // shown, and no pointer on either
    const look = (/** @type {string} */ sel) =>
      row.locator(sel).evaluate((b) => {
        const c = getComputedStyle(b);
        return {
          background: c.backgroundColor,
          color: c.color,
          border: c.border,
          weight: c.fontWeight,
          size: c.fontSize,
          padding: c.padding,
          height: b.getBoundingClientRect().height,
        };
      });
    expect(await look(ACCEPT)).toEqual(await look('.btn-edit'));
  });

  test('a text reached with the keyboard has a visible focus ring', async ({ page }) => {
    const row = page.locator(ROWS).nth(2);
    await row.locator('.col-en .segment-content').focus();
    await page.keyboard.press('Tab');
    const text = row.locator('.col-is .segment-content');
    await expect(text).toBeFocused();
    const ring = await text.evaluate((el) => {
      const c = getComputedStyle(el);
      const probe = document.createElement('i');
      probe.style.color = 'var(--accent)';
      el.append(probe);
      const accent = getComputedStyle(probe).color;
      probe.remove();
      return {
        style: c.outlineStyle,
        width: parseFloat(c.outlineWidth),
        accent: c.outlineColor === accent,
      };
    });
    expect(ring).toEqual({ style: 'solid', width: 2, accent: true });
  });

  test('Flýtilyklar lists the keys the table answers to', async ({ page }) => {
    const help = page.locator('#shortcuts-help');
    await expect(help.locator('dl')).toBeHidden();
    await help.locator('summary').click();
    await expect(help.locator('dt')).toHaveText([
      'Enter',
      'Ctrl+Enter',
      'Ctrl+Shift+Enter',
      'Ctrl+S',
      'Esc',
      'Ctrl+B, Ctrl+I', // not Ctrl+T, which the browser keeps (§C307 B4)
    ]);
  });
});

test.describe('W4: every way to confirm records the origin it did before', () => {
  /** @type {{segmentId: string, acceptOrigin: string}[]} */
  let sent;
  test.beforeEach(async ({ page }) => {
    sent = [];
    await loginAs(page, 'admin');
    await page.route('**/api/segment-editor/**/accept', (route) => {
      const { segmentId, acceptOrigin } = route.request().postDataJSON();
      sent.push({ segmentId, acceptOrigin });
      return route.fulfill({ json: { success: true } });
    });
    await openUnit(page);
  });

  /** @param {import('@playwright/test').Locator} row */
  const idOf = (row) => row.getAttribute('data-segment-id');

  test('the button, clicked: single', async ({ page }) => {
    const row = page.locator(ROWS).nth(2);
    const segmentId = await idOf(row);
    await pressInRow(row.locator(ACCEPT));
    await expect.poll(() => sent).toEqual([{ segmentId, acceptOrigin: 'single' }]);
  });

  test('the button, pressed with the keyboard: single', async ({ page }) => {
    const row = page.locator(ROWS).nth(2);
    const segmentId = await idOf(row);
    await row.locator('.col-is .segment-content').focus();
    await page.keyboard.press('Tab');
    await expect(row.locator(ACCEPT)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => sent).toEqual([{ segmentId, acceptOrigin: 'single' }]);
  });

  test('the key on the highlighted row: keyboard-stream', async ({ page }) => {
    await page.keyboard.press('Control+Shift+Enter');
    const segmentId = await idOf(page.locator(`${ROWS}.kbd-cursor`));
    expect(sent).toEqual([]); // the first press only highlights
    await page.keyboard.press('Control+Shift+Enter');
    await expect.poll(() => sent).toEqual([{ segmentId, acceptOrigin: 'keyboard-stream' }]);
  });

  test('the key in an open box: keyboard-stream, for that row', async ({ page }) => {
    const row = page.locator(ROWS).nth(2);
    const segmentId = await idOf(row);
    await pressInRow(row.locator('.btn-edit'));
    await expect(row.locator('.edit-panel.active textarea')).toBeFocused();
    await page.keyboard.press('Control+Shift+Enter');
    await expect.poll(() => sent).toEqual([{ segmentId, acceptOrigin: 'keyboard-stream' }]);
  });
});

test('on a touch screen, which has no pointer to rest on a row, every row shows its buttons', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ baseURL, hasTouch: true, isMobile: true });
  try {
    const page = await context.newPage();
    await loginAs(page, 'admin');
    await page.goto('/editor?book=efnafraedi-2e&chapter=1&module=m68667');
    await page.waitForLoadState('networkidle');
    await expect(page.locator(ROWS).nth(1)).toBeVisible({ timeout: 10000 });
    expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true); // control
    const total = await page.locator(ROWS).count();
    expect(await rowsShowingButtons(page)).toHaveLength(total);
  } finally {
    await context.close();
  }
});
