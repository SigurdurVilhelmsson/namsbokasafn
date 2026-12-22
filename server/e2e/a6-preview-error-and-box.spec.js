// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');
const { openMenu } = require('./helpers/toolbar');

/**
 * §C307 A6 (c) and (d), on the segment editor.
 *
 * (c) A preview that fails says so in one short Icelandic line, in the badge's error style, and never shows what the
 * server or the browser wrote in English (a server path could be in it). Only the preview's own 404 carries a line
 * written for the editor; a guard's 401 or 403 and the app's own 500 (server/middleware/errorHandler.js) carry English,
 * so the page shows its own line then.
 * The server's side is server/__tests__/previewErrorAnswer.test.js.
 *
 * (d) The edit box keeps an inner padding and, when it is not focused, a border and a background, while the coloured
 * copy under it keeps the same padding, so the two layers still line up (server/e2e/edit-box-grows.spec.js holds the
 * line-up itself).
 *
 * READ-ONLY: nothing is written to the server. The preview answers in (c) are stubbed on this page alone, except the
 * one 404, which is the server's own.
 */
const FAILED = 'Ekki tókst að sýna forskoðun.';
const NOTHING_PREPARED = 'Engin þýðing er tilbúin til forskoðunar í þessari einingu.';
const PREVIEW = '**/api/segment-editor/efnafraedi-2e/1/m68664/preview?*';

async function openUnit(page) {
  await loginAs(page, 'admin');
  await page.goto('/editor?book=efnafraedi-2e&chapter=1&module=m68664');
  await expect(page.locator('#btn-tool-preview')).toBeVisible({ timeout: 15000 });
}

test.describe('§C307 A6 (c): a failed preview says so in Icelandic', () => {
  const STUBS = [
    [
      'a render error, as the server answered it before',
      (route) =>
        route.fulfill({
          status: 500,
          json: {
            error:
              'Preview render failed: /home/someone/books/efnafraedi-2e/03-translated/mt-preview/ch01/m68664.cnxml: Unexpected close tag',
          },
        }),
    ],
    [
      'a render error, as the server answers it now',
      (route) =>
        route.fulfill({ status: 500, json: { error: 'Preview render failed', message: FAILED } }),
    ],
    [
      "the app's own 500, for an error outside the preview, whose message is English",
      (route) =>
        route.fulfill({
          status: 500,
          json: { error: 'Internal Server Error', message: 'An unexpected error occurred' },
        }),
    ],
    [
      "a guard's 403, whose message is English",
      (route) =>
        route.fulfill({
          status: 403,
          json: {
            error: 'Insufficient permissions',
            message: 'This action requires editor role or higher',
          },
        }),
    ],
    ['no answer at all', (route) => route.abort('failed')],
  ];
  for (const [what, stub] of STUBS) {
    test(`${what}: the short line, in the error style`, async ({ page }) => {
      await openUnit(page);
      await page.route(PREVIEW, stub);
      await openMenu(page, 'preview');
      await page.locator('#btn-preview').click();
      const badge = page.locator('#preview-badge');
      await expect(badge).toHaveText(FAILED);
      await expect(badge).toHaveClass(/\bfailed\b/);
    });
  }

  test("the server's own 404 keeps its line, in the error style", async ({ page }) => {
    await openUnit(page);
    await openMenu(page, 'preview');
    await page.locator('#preview-track').selectOption('faithful');
    await page.locator('#btn-preview').click();
    const badge = page.locator('#preview-badge');
    await expect(badge).toHaveText(NOTHING_PREPARED);
    await expect(badge).toHaveClass(/\bfailed\b/);
  });
});

/** The alpha of a computed colour: 'rgba(r, g, b, a)' gives a, 'rgb(r, g, b)' gives 1. */
const alphaOf = (color) => {
  const m = /^rgba\((?:[^,]+,){3}\s*([\d.]+)\)$/.exec(color);
  return m ? Number(m[1]) : 1;
};

test.describe('§C307 A6 (d): the edit box looks like a box', () => {
  async function openBox(page) {
    await openUnit(page);
    const row = page
      .locator('#segments-body tr[data-segment-id]')
      .filter({ has: page.locator('.btn-edit') })
      .first();
    await pressInRow(row.locator('.btn-edit'));
    const box = row.locator('.edit-panel.active textarea');
    await expect(box).toHaveCount(1);
    return box;
  }
  /**
   * The box's styles once its transitions have ended: its border colour fades on focus and blur, so a reading taken
   * at once is a colour on the way (a transparent border read on the way from the focus colour is not transparent).
   */
  const measure = (box) =>
    box.evaluate(async (ta) => {
      await Promise.all(ta.getAnimations().map((a) => a.finished.catch(() => null)));
      const bd = ta.parentElement.querySelector('.marker-backdrop');
      const t = getComputedStyle(ta);
      const b = getComputedStyle(bd);
      return {
        focused: document.activeElement === ta,
        pad: [t.paddingTop, t.paddingRight, t.paddingBottom, t.paddingLeft],
        backdropPad: [b.paddingTop, b.paddingRight, b.paddingBottom, b.paddingLeft],
        corners: [t.borderTopLeftRadius, t.borderBottomRightRadius],
        backdropCorners: [b.borderTopLeftRadius, b.borderBottomRightRadius],
        borderColor: t.borderTopColor,
        borderWidth: parseFloat(t.borderTopWidth),
        backgrounds: [t.backgroundColor, b.backgroundColor],
      };
    });

  test('the text stands off the edge, and the coloured copy keeps the same padding', async ({
    page,
  }) => {
    const box = await openBox(page);
    const m = await measure(box);
    for (const side of m.pad) expect(parseFloat(side)).toBeGreaterThanOrEqual(4);
    expect(m.backdropPad).toEqual(m.pad);
  });

  test("the coloured copy's background keeps to the box's rounded corners", async ({ page }) => {
    const box = await openBox(page);
    const m = await measure(box);
    expect(parseFloat(m.corners[0])).toBeGreaterThan(0); // the box is rounded, so the comparison is not of two zeros
    expect(m.backdropCorners).toEqual(m.corners);
  });

  test('not focused, it has a border and a background', async ({ page }) => {
    const box = await openBox(page);
    await box.evaluate((el) => el.blur());
    const m = await measure(box);
    expect(m.focused).toBe(false); // the measurement is of the box at rest
    expect(m.borderWidth).toBeGreaterThanOrEqual(1);
    expect(alphaOf(m.borderColor)).toBeGreaterThan(0);
    expect(Math.max(...m.backgrounds.map(alphaOf))).toBeGreaterThan(0);
  });

  test('focus still changes its border', async ({ page }) => {
    const box = await openBox(page);
    await box.evaluate((el) => el.blur());
    const rest = (await measure(box)).borderColor;
    await box.focus();
    const focused = await measure(box);
    expect(focused.focused).toBe(true);
    expect(focused.borderColor).not.toBe(rest);
  });
});
