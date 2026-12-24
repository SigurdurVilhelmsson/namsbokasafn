// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');
const { openMore } = require('./helpers/edit-box');

/**
 * §C307 B4: an open row shows its Icelandic once, in the box, which starts level with the English. The rendered text
 * stands below, and only while it says more than the box. The format buttons carry words, and what is seldom used
 * stands behind "Meira".
 *
 * READ-ONLY: nothing is written to the server. The unit's answer is rewritten on this page.
 */
const BOOK = '__e2e-fixture__';
const MODULE = 'm68664';
const MODULE_URL = `/api/segment-editor/${BOOK}/1/${MODULE}`;
const USERNAME = 'e2e-b4-edit-box';
const PLAIN = 'Efni hefur massa og tekur rúm.';
/** Several lines, so that an open row's format buttons come to stand where its Breyta stood. */
const LONG = Array.from(
  { length: 6 },
  () => 'Efni hefur massa og tekur rúm, og það er allt í kringum okkur.'
).join(' ');
const CODED = 'Efni er [[b:fast]] eða fljótandi.';

/** Open the fixture unit with `change` applied to its answer. @param {import('@playwright/test').Page} page @param {(data: any, paras: any[]) => void} [change] */
async function openUnit(page, change = () => {}) {
  await loginAs(page, 'admin', 88790, { username: USERNAME });
  // The page draws the rows three times as it opens: with the unit's answer, then with the terms and with the
  // repetitions. Each draw replaces every row but one with typed text (an open box is put back: §C311), so a test
  // starts after the third. The answers alone are not enough: the page draws a moment after each one arrives.
  await page.addInitScript(() => {
    const w = /** @type {any} */ (window);
    w.__rowDraws = 0;
    document.addEventListener('DOMContentLoaded', () => {
      const rows = /** @type {Element} */ (document.querySelector('#segments-body'));
      new MutationObserver((changes) => {
        w.__rowDraws += changes.filter((c) => c.addedNodes.length > 0).length;
      }).observe(rows, { childList: true });
    });
  });
  /** @type {any[]} */
  let paras = [];
  await page.route(`**${MODULE_URL}`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const data = await response.json();
    Object.assign(data, { mayWrite: true, edits: {}, acceptances: {}, otherPendingSegments: [] });
    paras = data.segments.filter((/** @type {any} */ s) => s.segmentType === 'para');
    paras[0].is = PLAIN;
    paras[1].is = CODED;
    change(data, paras);
    await route.fulfill({ response, json: data });
  });
  const background = Promise.all(
    ['terms', 'repetitions', 'figures'].map((what) =>
      page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/${what}`))
    )
  );
  await page.goto(`/editor?book=${BOOK}&chapter=1&module=${MODULE}`);
  await expect(page.locator('#editor-container')).toBeVisible({ timeout: 15000 });
  await background;
  await expect
    .poll(() => page.evaluate(() => /** @type {any} */ (window).__rowDraws))
    .toBeGreaterThanOrEqual(3);
  return paras.map((s) => page.locator(`#segments-body tr[data-segment-id="${s.segmentId}"]`));
}
/** @param {import('@playwright/test').Locator} row */
async function openBox(row) {
  await pressInRow(row.locator('.btn-edit'));
  const box = row.locator('.edit-panel.active textarea');
  await expect(box).toBeFocused();
  return box;
}
/** @param {import('@playwright/test').Locator} row */
const saved = (row) => row.locator('.col-is > .segment-content');
/** @param {import('@playwright/test').Locator} row */
const preview = (row) => row.locator('.preview-panel');

/** How far the box's first line of text starts below, and right of, where the row's texts start. @param {import('@playwright/test').Locator} row */
const boxOffset = (row) =>
  row.evaluate((tr) => {
    const el = (/** @type {string} */ sel) => /** @type {Element} */ (tr.querySelector(sel));
    const box = el('.edit-panel textarea');
    const c = getComputedStyle(box);
    const r = box.getBoundingClientRect();
    const cell = el('.col-is');
    return {
      down:
        r.top +
        parseFloat(c.borderTopWidth) +
        parseFloat(c.paddingTop) -
        el('.col-en .segment-content').getBoundingClientRect().top,
      right:
        r.left +
        parseFloat(c.borderLeftWidth) +
        parseFloat(c.paddingLeft) -
        (cell.getBoundingClientRect().left + parseFloat(getComputedStyle(cell).paddingLeft)),
    };
  });

test.describe('one copy of the text', () => {
  test('the saved text gives way to the box, and comes back when it closes', async ({ page }) => {
    const [row] = await openUnit(page);
    await expect(saved(row)).toBeVisible();
    const box = await openBox(row);
    await expect(box).toHaveValue(PLAIN);
    await expect(saved(row)).toBeHidden();
    await row.getByRole('button', { name: 'Hætta við', exact: true }).click();
    await expect(saved(row)).toBeVisible();
    await expect(saved(row)).toHaveText(PLAIN);
  });

  for (const width of [1280, 390]) {
    test(`at ${width} px the text in the box stands where the saved text stood, level with the English`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      // A pending edit of the reader's own puts a line under the text; it must not come between.
      const [row] = await openUnit(page, (data, paras) => {
        data.edits[paras[0].segmentId] = [
          {
            id: 978001,
            segment_id: paras[0].segmentId,
            status: 'pending',
            editor_username: USERNAME,
            category: null,
            editor_note: null,
            original_content: paras[0].is,
            edited_content: `${paras[0].is} Líka loft.`,
            created_at: '2026-12-22 10:00:00',
            applied_at: null,
          },
        ];
      });
      await openBox(row);
      const { down, right } = await boxOffset(row);
      expect(Math.abs(down)).toBeLessThanOrEqual(1);
      expect(Math.abs(right)).toBeLessThanOrEqual(1);
    });
  }

  test('a row with marked suggestions keeps its saved text, which shows them', async ({ page }) => {
    const [row, other] = await openUnit(page, (_data, paras) => {
      paras[0].suggestions = { groups: [], tagged: [] };
    });
    await openBox(row);
    await expect(saved(row)).toBeVisible();
    await openBox(other); // control: the row beside it has none
    await expect(saved(other)).toBeHidden();
  });
});

test.describe('the rendered text', () => {
  test('is not shown where it would only repeat the box', async ({ page }) => {
    const [row] = await openUnit(page);
    await openBox(row);
    await expect(preview(row)).toBeHidden();
  });

  test('is shown below the box and Vista where the text has codes', async ({ page }) => {
    const [, row] = await openUnit(page);
    await openBox(row);
    await expect(preview(row)).toBeVisible();
    await expect(preview(row)).toHaveText('Efni er fast eða fljótandi.');
    await expect(row.getByText('Svona lítur textinn út')).toBeVisible();
    const top = (/** @type {string} */ sel) =>
      row.locator(sel).evaluate((e) => e.getBoundingClientRect().top);
    expect(await top('.preview-panel')).toBeGreaterThan(await top('[data-action="saveEdit"]'));
  });

  test('comes with the first code typed and goes with the last', async ({ page }) => {
    const [row] = await openUnit(page);
    const box = await openBox(row);
    await box.fill('H[[sub:2]]O & <efni>');
    await expect(preview(row)).toBeVisible();
    await expect(preview(row)).toHaveText('H2O & <efni>');
    await box.fill('Vatn & <efni>');
    await expect(preview(row)).toBeHidden();
  });

  test('follows Endurstilla', async ({ page }) => {
    const [row] = await openUnit(page);
    page.on('dialog', (d) => d.accept().catch(() => {}));
    const box = await openBox(row);
    await box.fill(CODED);
    await expect(preview(row)).toBeVisible();
    await openMore(row);
    await row.locator('.btn-revert').click();
    await expect(box).toHaveValue(PLAIN);
    await expect(preview(row)).toBeHidden();
  });
});

test.describe('the format buttons', () => {
  test('say what they do, and their tooltips promise only keys that work', async ({ page }) => {
    const [row] = await openUnit(page);
    await openBox(row);
    const shown = await row
      .locator('.edit-panel.active .format-toolbar button')
      .evaluateAll((bs) =>
        bs.map((b) => [
          b.getAttribute('data-format'),
          /** @type {HTMLElement} */ (b).innerText.replace(/\s+/g, ' ').trim(),
          b.getAttribute('title'),
        ])
      );
    // Ctrl+T is the browser's: it opens a tab and never reaches the page (measured 2026-12-22 with a real key press).
    expect(shown).toEqual([
      ['bold', 'Feitletra', 'Ctrl+B'],
      ['italic', 'Skáletra', 'Ctrl+I'],
      ['term', 'Hugtak', null],
      ['underline', 'Undirstrika', null],
      ['sub', 'Lækka x2', 'Niðurskrift'],
      ['sup', 'Hækka x2', 'Uppskrift'],
    ]);
  });

  test('the shortcut list does not offer Ctrl+T', async ({ page }) => {
    await openUnit(page);
    await expect(page.locator('#shortcuts-help')).toContainText('Ctrl+B, Ctrl+I');
    await expect(page.locator('#shortcuts-help')).not.toContainText('Ctrl+T');
  });
});

test.describe('a double click on Breyta', () => {
  // The box opens under the pointer, and a format button can stand where Breyta stood. The second click of the same
  // double click was meant for Breyta.
  //
  // The page tells the two clicks of one double click by the time between them. Here that time is the page's own clock,
  // stopped, and moved only by runFor: in real time a busy machine brought the second press too late (2026-12-24).
  const SOON_MS = 100; // well inside a double click
  const LATER_MS = 2000; // well after one
  /** openUnit, and then the page's clock stops. The page draws its rows by that clock, so it runs until they stand.
   * It stops at a time ahead of the page's, for it cannot stop at one that has passed: 10 s leaves a slow machine room.
   * @param {import('@playwright/test').Page} page @param {(data: any, paras: any[]) => void} [change] */
  async function openUnitAndStopTheClock(page, change) {
    await page.clock.install();
    const rows = await openUnit(page, change);
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 10000);
    return rows;
  }

  for (const alone of [false, true]) {
    test(`changes no text and leaves the caret in the box, ${alone ? 'Breyta first in its row' : 'Breyta after Staðfesta'}`, async ({
      page,
    }) => {
      const [row] = await openUnitAndStopTheClock(page, (data, paras) => {
        paras[0].is = LONG;
        if (!alone) return;
        data.edits[paras[0].segmentId] = [
          {
            id: 978002,
            segment_id: paras[0].segmentId,
            status: 'approved',
            editor_username: USERNAME,
            category: null,
            editor_note: null,
            original_content: paras[0].is,
            edited_content: LONG,
            created_at: '2026-12-22 10:00:00',
            applied_at: '2026-12-22 11:00:00',
          },
        ];
      });
      const edit = row.locator('.btn-edit');
      await edit.scrollIntoViewIfNeeded();
      await row.hover();
      const at = /** @type {{x: number, y: number, width: number, height: number}} */ (
        await edit.boundingBox()
      );
      // Across the whole button: what stands under it afterwards depends on where it was pressed.
      let onFormat = 0;
      for (const part of [0.1, 0.5, 0.9]) {
        const x = at.x + at.width * part;
        const y = at.y + at.height / 2;
        await page.mouse.click(x, y);
        const box = row.locator('.edit-panel.active textarea');
        await expect(box).toBeFocused();
        onFormat += await page.evaluate(
          ([px, py]) => (document.elementFromPoint(px, py)?.closest('[data-format]') ? 1 : 0),
          [x, y]
        );
        await page.clock.runFor(SOON_MS);
        await page.mouse.down({ clickCount: 2 });
        await page.mouse.up({ clickCount: 2 });
        await expect(box).toHaveValue(LONG);
        await expect(box).toBeFocused();
        await expect(row.locator('.seg-save-ind')).not.toHaveClass(/dirty/);
        await row.getByRole('button', { name: 'Hætta við', exact: true }).click();
        await expect(row.locator('.edit-panel.active')).toHaveCount(0);
        await row.hover();
        await page.clock.runFor(LATER_MS); // the next press starts anew
      }
      expect(onFormat).toBeGreaterThan(0); // control: without the guard, a code would go in
    });
  }

  test("a press on another row's Breyta is answered, even at the same place straight after", async ({
    page,
  }) => {
    const [first, second] = await openUnitAndStopTheClock(page);
    await first.locator('.btn-edit').scrollIntoViewIfNeeded();
    await first.hover();
    const at = /** @type {{x: number, y: number, width: number, height: number}} */ (
      await first.locator('.btn-edit').boundingBox()
    );
    const x = at.x + at.width / 2;
    const y = at.y + at.height / 2;
    await page.mouse.click(x, y);
    // The page scrolls and brings the next row's Breyta to where the first one was pressed.
    const left = await second.evaluate(
      (tr, [px, py]) => {
        const r = /** @type {Element} */ (tr.querySelector('.btn-edit')).getBoundingClientRect();
        window.scrollBy({ top: r.top + r.height / 2 - py, behavior: 'instant' });
        const now = /** @type {Element} */ (tr.querySelector('.btn-edit')).getBoundingClientRect();
        return Math.max(
          Math.abs(now.left + now.width / 2 - px),
          Math.abs(now.top + now.height / 2 - py)
        );
      },
      [x, y]
    );
    expect(left).toBeLessThanOrEqual(5); // control: it is the same place, by the guard's own measure
    await page.mouse.move(x, y);
    await page.clock.runFor(SOON_MS);
    await page.mouse.click(x, y);
    await expect(first.locator('.edit-panel.active')).toHaveCount(1);
    await expect(second.locator('.edit-panel.active')).toHaveCount(1);
  });

  for (const { when, typed, after, answered } of [
    { when: 'nothing entered in between, is not', typed: false, after: SOON_MS, answered: false },
    { when: 'text entered in between, is answered', typed: true, after: SOON_MS, answered: true },
    { when: 'long after, is answered', typed: false, after: LATER_MS, answered: true },
  ]) {
    test(`a press at the same place, ${when}`, async ({ page }) => {
      const [row] = await openUnitAndStopTheClock(page);
      const edit = row.locator('.btn-edit');
      const more = row.locator('.edit-more-button');
      await edit.scrollIntoViewIfNeeded();
      await row.hover();
      const at = /** @type {{x: number, y: number, width: number, height: number}} */ (
        await edit.boundingBox()
      );
      const x = at.x + at.width / 2;
      const y = at.y + at.height / 2;
      await page.mouse.click(x, y);
      if (typed) await row.locator('.edit-panel.active textarea').fill('Nýr texti');
      // Meira is brought under the point of the press: any button of the box can come to stand there.
      const there = await more.evaluate(
        (b, [px, py]) => {
          const r = b.getBoundingClientRect();
          /** @type {HTMLElement} */ (b).style.cssText =
            `transition: none; position: relative; z-index: 99; translate: ${px - r.left - r.width / 2}px ${py - r.top - r.height / 2}px`;
          return document.elementFromPoint(px, py) === b;
        },
        [x, y]
      );
      expect(there).toBe(true); // control: the press does meet the button
      await page.clock.runFor(after);
      await page.mouse.click(x, y);
      await expect(more).toHaveAttribute('aria-expanded', String(answered));
    });
  }

  test('a press elsewhere in the box straight after Breyta is answered', async ({ page }) => {
    const [row] = await openUnitAndStopTheClock(page);
    await openBox(row);
    await row.locator('.edit-more-button').click();
    await expect(row.locator('.btn-revert')).toBeVisible();
  });

  test('a double click on a format button still puts its code on and takes it off', async ({
    page,
  }) => {
    const [row] = await openUnit(page);
    const box = await openBox(row);
    await box.fill('Efni');
    await box.selectText();
    await row.locator('.tb-bold').dblclick();
    await expect(box).toHaveValue('Efni');
    await row.locator('.tb-bold').click({ delay: 20 });
    await expect(box).toHaveValue('[[b:Efni]]');
  });
});

test.describe('the buttons of an open row', () => {
  test('Breyta gives way, and Staðfesta stands below the box', async ({ page }) => {
    const [row] = await openUnit(page);
    await openBox(row);
    await expect(row.locator('.btn-edit')).toBeHidden();
    await expect(row.locator('.btn-edit')).toHaveCount(1); // still in the row: the keyboard path reads it there
    const accept = row.locator('.btn-accept');
    await expect(accept).toBeVisible();
    const bottom = await row
      .locator('.edit-panel')
      .evaluate((e) => e.getBoundingClientRect().bottom);
    expect(await accept.evaluate((e) => e.getBoundingClientRect().top)).toBeGreaterThanOrEqual(
      bottom
    );
  });

  test('Vista and Hætta við stand side by side, the other two behind Meira', async ({ page }) => {
    const [row] = await openUnit(page);
    await openBox(row);
    const names = await row
      .locator('.edit-controls button:visible')
      .evaluateAll((bs) => bs.map((b) => (b.textContent || '').trim()));
    expect(names).toEqual(['Vista', 'Hætta við', 'Meira']);
    // On one line at the default 1280 px. A button's own height may round differently, so allow it that.
    const tops = await row
      .locator('.edit-controls button:visible')
      .evaluateAll((bs) => bs.map((b) => b.getBoundingClientRect().top));
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(5);
    await expect(row.locator('.btn-propagate')).toBeHidden();
    await expect(row.locator('.btn-revert')).toBeHidden();
    await openMore(row);
    await expect(row.locator('.btn-propagate')).toBeVisible();
    await expect(row.locator('.btn-revert')).toBeVisible();
    await row.locator('.edit-more-button').click();
    await expect(row.locator('.btn-revert')).toBeHidden();
  });

  test('Escape closes Meira first and asks nothing about unsaved text', async ({ page }) => {
    const [row] = await openUnit(page);
    /** @type {string[]} */
    const asked = [];
    page.on('dialog', (d) => {
      asked.push(d.message());
      d.dismiss().catch(() => {});
    });
    const box = await openBox(row);
    await box.fill('Óvistað');
    await openMore(row);
    await box.focus();
    await page.keyboard.press('Escape');
    await expect(row.locator('.btn-revert')).toBeHidden();
    await expect(row.locator('.edit-more-button')).toBeFocused();
    await expect(box).toHaveValue('Óvistað');
    expect(asked).toEqual([]);
    await page.keyboard.press('Escape'); // control: the next one reaches the text, and asks
    await expect.poll(() => asked.length).toBe(1);
  });

  test('a choice in Meira closes it and keeps the focus in the box', async ({ page }) => {
    const [row] = await openUnit(page);
    page.on('dialog', (d) => d.accept().catch(() => {}));
    const box = await openBox(row);
    await box.fill('Óvistað');
    await openMore(row);
    await row.locator('.btn-revert').click();
    await expect(box).toHaveValue(PLAIN);
    await expect(row.locator('.btn-revert')).toBeHidden();
    await expect(row.locator('.edit-more-button')).toBeFocused();
  });

  test('a box opened again starts with Meira closed', async ({ page }) => {
    const [row] = await openUnit(page);
    await openBox(row);
    await openMore(row);
    await row.getByRole('button', { name: 'Hætta við', exact: true }).click();
    await openBox(row);
    await expect(row.locator('.btn-revert')).toBeHidden();
  });

  for (const width of [1280, 390]) {
    test(`Meira is whole on the unit's last row at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openUnit(page);
      const row = page.locator('#segments-body tr.segment-row').last();
      await openBox(row);
      await openMore(row);
      for (const sel of ['.btn-propagate', '.btn-revert']) {
        const button = row.locator(sel);
        await button.scrollIntoViewIfNeeded();
        await expect(button).toBeInViewport({ ratio: 0.95 }); // the edges round to a part of a pixel
        await button.click({ trial: true }); // nothing stands over it, and nothing cuts it off
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      ).toBeLessThanOrEqual(0);
    });
  }
});
