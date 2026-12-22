// @ts-check
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');
const { openMenu } = require('./helpers/toolbar');

/**
 * Design two, IR-17 (row 3; docs/superpowers/specs/2026-12-13-pass1-messages-undo-returned-rows-design.md, approved by
 * [USER] on 2026-12-18): Ctrl+Z works after the format buttons and after a term from the lookup, because both now put
 * their characters in with the browser's own insert command; and a looked-up term never goes into a closed box, where
 * the row would hold a change nobody sees: with no open box the term is copied instead.
 *
 * Ctrl+Z here is the browser's own undo, pressed as a key. The first test is the control: it shows that typed text can
 * be undone in this harness, so a failing undo below is the page's doing, not the harness's.
 *
 * WHERE IT RUNS. Pass 1, the fixture book's unit m68664, opened by an admin. Nothing is written: no save is sent except
 * the one the last test stubs. The person ids (37000-37999) and the username are this spec's own.
 */
const UI = new Function(
  `${fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'ui-strings.js'), 'utf8')}; return UI;`
)();

const BOOK = '__e2e-fixture__';
const CHAPTER = '1';
const MODULE = 'm68664';
const UNIT_URL = `/api/segment-editor/${BOOK}/${CHAPTER}/${MODULE}`;
const RUN_ID = Date.now();
const PERSON = { id: 37000 + (RUN_ID % 1000), username: `e2e-undo-closed-box-${RUN_ID}` };
const TERM = 'vatnsgufa';

/** @param {import('@playwright/test').Page} page */
async function openUnit(page) {
  await loginAs(page, 'admin', PERSON.id, { username: PERSON.username });
  const background = Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === `${UNIT_URL}/terms`),
    page.waitForResponse((r) => new URL(r.url()).pathname === `${UNIT_URL}/repetitions`),
  ]);
  await page.goto(`/editor?book=${BOOK}&chapter=${CHAPTER}&module=${MODULE}`);
  await expect(page.locator('#editor-container')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#segments-body tr[data-segment-id]').first()).toBeVisible({
    timeout: 15000,
  });
  await background;
}

/**
 * A translated row's pane, opened, its box focused with the caret at the end.
 * @param {import('@playwright/test').Page} page
 */
async function openBox(page) {
  const res = await page.request.get(UNIT_URL);
  expect(res.status()).toBe(200);
  const seg = (await res.json()).segments.find((/** @type {any} */ s) => s.hasTranslation && s.is);
  expect(seg, 'harness: the unit has a translated row').toBeTruthy();
  const row = page.locator(`#segments-body tr[data-segment-id="${seg.segmentId}"]`);
  await pressInRow(row.locator('.btn-edit').first());
  const box = row.locator('.edit-panel.active textarea');
  await expect(box).toBeVisible();
  await box.focus();
  await box.evaluate((/** @type {HTMLTextAreaElement} */ ta) =>
    ta.setSelectionRange(ta.value.length, ta.value.length)
  );
  return { row, box, start: await box.inputValue() };
}

/**
 * Press Ctrl+Z until the box holds `want`, at most `max` times; the box's value at the end.
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Locator} box
 */
async function undoUntil(page, box, want, max = 10) {
  for (let i = 0; i < max && (await box.inputValue()) !== want; i++) {
    await page.keyboard.press('Control+z');
  }
  return box.inputValue();
}

/** Select the last `n` characters of the box. */
const selectLast = (box, n) =>
  box.evaluate(
    (/** @type {HTMLTextAreaElement} */ ta, k) =>
      ta.setSelectionRange(ta.value.length - k, ta.value.length),
    n
  );

/** The lookup answers with one term, whatever is asked. */
async function stubLookup(page) {
  await page.route(
    (url) => url.pathname === '/api/segment-editor/terminology/lookup',
    (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ terms: [{ english: 'steam', icelandic: TERM, domain: null }] }),
      })
  );
}

/** Look the term up and click it in the list. Returns where the focus was at the click. */
async function pickTerm(page) {
  await openMenu(page, 'search');
  const input = page.locator('#term-lookup');
  await input.click();
  await input.fill('ste');
  const item = page.locator(`#term-lookup-results .term-lookup-item[data-term="${TERM}"]`);
  await expect(item).toBeVisible();
  const focusAtClick = await page.evaluate(() =>
    document.activeElement ? document.activeElement.id : ''
  );
  await item.click();
  return focusAtClick;
}

test.describe('Ctrl+Z after the format buttons and a looked-up term (design two, IR-17)', () => {
  test('control: typed text can be undone with Ctrl+Z in this harness', async ({ page }) => {
    await openUnit(page);
    const { box, start } = await openBox(page);
    await page.keyboard.type(' uxq');
    await expect(box).toHaveValue(`${start} uxq`);
    expect(await undoUntil(page, box, start)).toBe(start);
  });

  test('the bold button: one Ctrl+Z takes the code off and keeps the word, and the typing before it can still be undone', async ({
    page,
  }) => {
    await openUnit(page);
    const { row, box, start } = await openBox(page);
    await page.keyboard.type(' uxq');
    const typed = `${start} uxq`;
    await selectLast(box, 3);
    await row.locator('.edit-panel.active .tb-bold').click();
    const wrapped = await box.inputValue();
    expect(wrapped).not.toBe(typed);
    expect(wrapped.startsWith(`${start} `)).toBe(true);
    await page.keyboard.press('Control+z');
    await expect(box).toHaveValue(typed);
    expect(await undoUntil(page, box, start)).toBe(start);
  });

  test('Ctrl+B, the same through the keyboard', async ({ page }) => {
    await openUnit(page);
    const { box, start } = await openBox(page);
    await page.keyboard.type(' uxq');
    const typed = `${start} uxq`;
    await selectLast(box, 3);
    await page.keyboard.press('Control+b');
    await expect(box).not.toHaveValue(typed);
    await page.keyboard.press('Control+z');
    await expect(box).toHaveValue(typed);
  });

  test('a term from the lookup goes in at the caret, and one Ctrl+Z takes it out', async ({
    page,
  }) => {
    await openUnit(page);
    await stubLookup(page);
    const { box, start } = await openBox(page);
    const focusAtClick = await pickTerm(page);
    // Why the rule is "the box last used, in an open pane", not "the box with the focus": at the click it is the
    // lookup's own field that has the focus.
    expect(focusAtClick).toBe('term-lookup');
    await expect(box).toHaveValue(start + TERM);
    await expect(box).toBeFocused();
    await page.keyboard.press('Control+z');
    await expect(box).toHaveValue(start);
  });

  test('after Ctrl+Z the term stays in the record: the next save still carries it', async ({
    page,
  }) => {
    await openUnit(page);
    await stubLookup(page);
    const { row, box, start } = await openBox(page);
    await pickTerm(page);
    await expect(box).toHaveValue(start + TERM);
    await page.keyboard.press('Control+z');
    await expect(box).toHaveValue(start);
    await page.keyboard.type(' q'); // a changed text, so Vista sends a save
    /** @type {(v: any) => void} */
    let resolvePosted = () => {};
    const posted = new Promise((r) => (resolvePosted = r));
    await page.route(
      '**/edit',
      async (route) => {
        resolvePosted(route.request().postDataJSON());
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            editId: 1,
            updated: true,
            termWarnings: [],
            qaFindings: [],
          }),
        });
      },
      { times: 1 }
    );
    await row.locator('.edit-panel.active button.btn-primary').click();
    const body = /** @type {any} */ (await posted);
    expect(body.editedContent).toBe(`${start} q`);
    expect(body.assists.filter((/** @type {any} */ a) => a.itemType === 'term-insert')).toEqual([
      expect.objectContaining({ itemType: 'term-insert', detail: { term: TERM } }),
    ]);
  });
});

test.describe('a second press of the same button takes the code off (design two, IR-17, row 9)', () => {
  test('bold twice on a selection: the code goes, the word stays selected, and one Ctrl+Z brings the code back', async ({
    page,
  }) => {
    await openUnit(page);
    const { row, box, start } = await openBox(page);
    await page.keyboard.type(' uxq');
    const typed = `${start} uxq`;
    await selectLast(box, 3);
    const bold = row.locator('.edit-panel.active .tb-bold');
    await bold.click();
    const wrapped = await box.inputValue();
    expect(wrapped).not.toBe(typed); // the control: the first press wrote a code
    await bold.click();
    await expect(box).toHaveValue(typed);
    const selected = await box.evaluate((/** @type {HTMLTextAreaElement} */ ta) =>
      ta.value.slice(ta.selectionStart, ta.selectionEnd)
    );
    expect(selected).toBe('uxq');
    await page.keyboard.press('Control+z');
    await expect(box).toHaveValue(wrapped);
  });

  test('Ctrl+B twice, the same through the keyboard', async ({ page }) => {
    await openUnit(page);
    const { box, start } = await openBox(page);
    await page.keyboard.type(' uxq');
    const typed = `${start} uxq`;
    await selectLast(box, 3);
    await page.keyboard.press('Control+b');
    await expect(box).not.toHaveValue(typed);
    await page.keyboard.press('Control+b');
    await expect(box).toHaveValue(typed);
  });

  test('with nothing selected, the first press leaves an empty pair at the caret and the second takes it away', async ({
    page,
  }) => {
    await openUnit(page);
    const { row, box, start } = await openBox(page);
    const italic = row.locator('.edit-panel.active .tb-italic');
    await italic.click();
    await expect(box).not.toHaveValue(start);
    await italic.click();
    await expect(box).toHaveValue(start);
    const caret = await box.evaluate((/** @type {HTMLTextAreaElement} */ ta) => [
      ta.selectionStart,
      ta.selectionEnd,
    ]);
    expect(caret).toEqual([start.length, start.length]);
    // Taken off through the same undoable insert: one Ctrl+Z brings the empty pair back.
    await page.keyboard.press('Control+z');
    await expect(box).not.toHaveValue(start);
  });

  test('a code taken off adds nothing to the record: the save carries the first press only, as after Ctrl+Z', async ({
    page,
  }) => {
    await openUnit(page);
    const { row, box, start } = await openBox(page);
    await page.keyboard.type(' uxq');
    await selectLast(box, 3);
    const bold = row.locator('.edit-panel.active .tb-bold');
    await bold.click();
    await bold.click();
    await expect(box).toHaveValue(`${start} uxq`);
    /** @type {(v: any) => void} */
    let resolvePosted = () => {};
    const posted = new Promise((r) => (resolvePosted = r));
    await page.route(
      '**/edit',
      async (route) => {
        resolvePosted(route.request().postDataJSON());
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            editId: 1,
            updated: false,
            termWarnings: [],
            qaFindings: [],
          }),
        });
      },
      { times: 1 }
    );
    await row.locator('.edit-panel.active button.btn-primary').click();
    const body = /** @type {any} */ (await posted);
    expect(body.editedContent).toBe(`${start} uxq`);
    expect(body.assists.filter((/** @type {any} */ a) => a.itemType === 'markup-wrap')).toEqual([
      expect.objectContaining({ itemType: 'markup-wrap', source: 'toolbar' }),
    ]);
  });
});

test.describe('a looked-up term never goes into a closed box (design two, IR-17)', () => {
  test('with the pane closed, the term is copied, and the row is left as it was', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openUnit(page);
    await stubLookup(page);
    const { row, start } = await openBox(page);
    await page.keyboard.press('Escape'); // nothing typed, so the pane just closes
    await expect(row.locator('.edit-panel.active')).toHaveCount(0);
    await pickTerm(page);
    await expect(page.locator('#term-lookup')).toHaveAttribute('placeholder', UI.termLookup.copied);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(TERM);
    // The closed pane's box, read without the open pane the other tests' locator needs.
    expect(await row.locator('textarea[id^="textarea-"]').inputValue()).toBe(start);
    await expect(row.locator('.seg-save-ind.dirty')).toHaveCount(0);

    // And no item is recorded for it: the row's next save carries no term-insert.
    await pressInRow(row.locator('.btn-edit').first());
    const box = row.locator('.edit-panel.active textarea');
    await expect(box).toHaveValue(start);
    await box.focus();
    await box.evaluate((/** @type {HTMLTextAreaElement} */ ta) =>
      ta.setSelectionRange(ta.value.length, ta.value.length)
    );
    await page.keyboard.type(' q');
    /** @type {(v: any) => void} */
    let resolvePosted = () => {};
    const posted = new Promise((r) => (resolvePosted = r));
    await page.route(
      '**/edit',
      async (route) => {
        resolvePosted(route.request().postDataJSON());
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            editId: 1,
            updated: true,
            termWarnings: [],
            qaFindings: [],
          }),
        });
      },
      { times: 1 }
    );
    await row.locator('.edit-panel.active button.btn-primary').click();
    const body = /** @type {any} */ (await posted);
    expect(body.editedContent).toBe(`${start} q`);
    expect(body.assists.filter((/** @type {any} */ a) => a.itemType === 'term-insert')).toEqual([]);
  });
});

test.describe('when the browser will not insert, the old way still does it (design two, IR-17)', () => {
  test('the bold button with no insert command: the code goes in and the row counts as changed', async ({
    page,
  }) => {
    await openUnit(page);
    const { row, box, start } = await openBox(page);
    await page.keyboard.type(' uxq');
    await selectLast(box, 3);
    await page.evaluate(() => {
      document.execCommand = () => false;
    });
    await row.locator('.edit-panel.active .tb-bold').click();
    const wrapped = await box.inputValue();
    expect(wrapped.startsWith(`${start} `)).toBe(true);
    expect(wrapped).toContain('uxq');
    expect(wrapped).not.toBe(`${start} uxq`);
    await expect(row.locator('.seg-save-ind.dirty')).toHaveCount(1);
  });

  test('an insert command that says it worked but changed nothing: the old way still does it', async ({
    page,
  }) => {
    await openUnit(page);
    const { row, box, start } = await openBox(page);
    await page.keyboard.type(' uxq');
    await selectLast(box, 3);
    await page.evaluate(() => {
      document.execCommand = () => true;
    });
    await row.locator('.edit-panel.active .tb-bold').click();
    const wrapped = await box.inputValue();
    expect(wrapped.startsWith(`${start} `)).toBe(true);
    expect(wrapped).not.toBe(`${start} uxq`);
    await expect(row.locator('.seg-save-ind.dirty')).toHaveCount(1);
  });
});
