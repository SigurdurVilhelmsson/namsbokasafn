// @ts-check
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');
const { menuButton, menuPanel, openMenu, setFilter } = require('./helpers/toolbar');

/**
 * §C307 B1: one toolbar stands above the rows and stays in view. It holds the unit's title, how many rows are left,
 * the save state (shown once), and buttons for the searches, the filters, the preview, the head editors' panels and
 * "Merkja sem lokið".
 *
 * READ-ONLY: nothing is written to the server. Where a test needs edits, the unit's answer is rewritten on this page.
 */
const UI = new Function(
  `${fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'ui-strings.js'), 'utf8')}; return UI;`
)();
const BOOK = '__e2e-fixture__';
const MODULE = 'm68664';
const MODULE_URL = `/api/segment-editor/${BOOK}/1/${MODULE}`;
const BAR = '.unit-toolbar';
/** How far down the page the first row may start at 1280 × 900. Before B1 it was 1019 px (admin), 803 px (editor). */
const FIRST_ROW_MAX = 420;

let editId = 977000;
/** @param {any} seg @param {string} status @param {string} at */
const editOf = (seg, status, at) => ({
  id: ++editId,
  segment_id: seg.segmentId,
  status,
  editor_username: 'e2e-someone-else',
  category: null,
  editor_note: null,
  original_content: seg.is,
  edited_content: `${seg.is} (e2e)`,
  created_at: at,
  applied_at: null,
});

/**
 * Open the fixture unit. `plan` rewrites its answer: it gets the segments and returns the edits and acceptances.
 * @param {import('@playwright/test').Page} page
 * @param {{ role?: 'admin' | 'editor', query?: string, plan?: (segs: any[]) => { edits: any, acceptances: any } }} [options]
 */
async function openUnit(page, { role = 'admin', query = '', plan } = {}) {
  await loginAs(page, role);
  /** @type {any} */
  let data = null;
  await page.route(`**${MODULE_URL}`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    data = await response.json();
    data.mayWrite = true;
    Object.assign(data, plan ? plan(data.segments) : { edits: {}, acceptances: {} });
    await route.fulfill({ response, json: data });
  });
  const background = Promise.all(
    ['terms', 'repetitions', 'figures'].map((what) =>
      page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/${what}`))
    )
  );
  await page.goto(`/editor?book=${BOOK}&chapter=1&module=${MODULE}${query}`);
  await expect(page.locator('#editor-container')).toBeVisible({ timeout: 15000 });
  await background;
  return data;
}

/** @param {import('@playwright/test').Page} page */
const rows = (page) => page.locator('#segments-body tr.segment-row');
/** @param {import('@playwright/test').Page} page */
const firstRowTop = (page) =>
  page.evaluate(
    () =>
      /** @type {Element} */ (document.querySelector('#segments-body tr')).getBoundingClientRect()
        .top + window.scrollY
  );
/** The elements in the window's page that show `text` themselves. @param {import('@playwright/test').Page} page @param {string} text */
const shownTimes = (page, text) =>
  page.evaluate(
    (t) =>
      [...document.querySelectorAll('body *')].filter(
        (el) =>
          [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent || '').includes(t)) &&
          el.getClientRects().length > 0 &&
          !['SCRIPT', 'STYLE'].includes(el.tagName)
      ).length,
    text
  );
/** Type into the box of a paragraph, unsaved. @param {import('@playwright/test').Page} page @param {any} data */
async function typeInBox(page, data) {
  const para = data.segments.find((/** @type {any} */ s) => s.segmentType === 'para');
  const row = page.locator(`#segments-body tr[data-segment-id="${para.segmentId}"]`);
  await pressInRow(row.locator('.btn-edit').first());
  const box = row.locator('textarea').first();
  await box.fill('B1 óvistað');
  return box;
}

test.describe('the first row starts near the top', () => {
  for (const role of /** @type {const} */ (['admin', 'editor'])) {
    test(`at 1280 × 900, for ${role}`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 900 });
      await openUnit(page, { role });
      expect(await firstRowTop(page)).toBeLessThanOrEqual(FIRST_ROW_MAX);
    });
  }
});

test.describe('what the toolbar holds', () => {
  test('the title, what is left and the save state stay in view while the rows scroll', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openUnit(page);
    await page.evaluate(() => window.scrollTo(0, 2500));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(2000);
    const bar = page.locator(BAR);
    for (const id of ['module-title', 'module-progress-text', 'save-status-text', 'btn-done']) {
      await expect(bar.locator(`#${id}`)).toBeInViewport({ ratio: 1 });
    }
    for (const name of /** @type {const} */ (['search', 'filter', 'preview', 'manage'])) {
      await expect(menuButton(page, name)).toBeInViewport({ ratio: 1 });
    }
  });

  test('at the end of a unit, "Merkja sem lokið" says in view that it was recorded', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openUnit(page);
    await page.route(`**${MODULE_URL}/done`, (route) =>
      route.fulfill({ json: { success: true, doneAt: '2026-12-22 10:00:00' } })
    );
    page.on('dialog', (d) => d.accept().catch(() => {}));
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(2000);
    await page.locator('#btn-done').click();
    await expect(page.locator('#done-trace')).toContainText('Merkt sem lokið ');
    await expect(page.locator('#done-trace')).toBeInViewport({ ratio: 1 });
  });

  test('what is left counts the rows without an edit or a confirmation', async ({ page }) => {
    const data = await openUnit(page, {
      plan: (segs) => ({
        edits: { [segs[1].segmentId]: [editOf(segs[1], 'pending', '2026-12-20 01:00:00')] },
        acceptances: { [segs[2].segmentId]: { segment_id: segs[2].segmentId } },
      }),
    });
    const total = data.segments.length;
    await expect(page.locator('#module-progress-text')).toHaveText(
      `${total - 2} af ${total} eftir`
    );
  });

  test('the save state and the progress are each shown once', async ({ page }) => {
    const data = await openUnit(page);
    const left = UI.segmentEditor.remaining(data.segments.length, data.segments.length);
    expect(await shownTimes(page, UI.save.nothingUnsaved)).toBe(1);
    expect(await shownTimes(page, left)).toBe(1);
    await typeInBox(page, data);
    await expect(page.locator('#save-status-text')).toHaveText(UI.save.unsaved(1));
    expect(await shownTimes(page, UI.save.unsaved(1))).toBe(1);
  });

  test('what must always be seen stands in no menu', async ({ page }) => {
    await openUnit(page);
    const inMenu = await page.evaluate(() =>
      [
        'research-capture-line',
        'done-trace',
        'read-only-banner',
        'resume-row',
        'review-bar',
      ].filter((id) => /** @type {Element} */ (document.getElementById(id)).closest('.tool-panel'))
    );
    expect(inMenu).toEqual([]);
    await expect(page.locator('.tool-panel')).toHaveCount(4); // the control: the menus are there to be in
  });
});

test.describe('the menus', () => {
  test("a head editor's panels stand behind one button; an editor has no such button", async ({
    page,
  }) => {
    await openUnit(page);
    for (const id of ['review-summary-panel', 'pipeline-panel', 'apply-panel']) {
      await expect(page.locator(`#${id}`)).toBeHidden();
    }
    const panel = await openMenu(page, 'manage');
    for (const id of ['review-summary-panel', 'pipeline-panel', 'apply-panel']) {
      await expect(panel.locator(`#${id}`)).toBeVisible();
    }
    await openUnit(page, { role: 'editor' });
    await expect(menuButton(page, 'filter')).toBeVisible();
    await expect(menuButton(page, 'manage')).toBeHidden();
  });

  test('an admin who previews the editor role with a unit open loses the menu, and gets it back', async ({
    page,
  }) => {
    await openUnit(page);
    await openMenu(page, 'manage');
    await page.locator('#role-preview-select').selectOption('editor');
    await expect(menuButton(page, 'manage')).toBeHidden();
    await expect(menuPanel(page, 'manage')).toBeHidden();
    await page.locator('#role-preview-select').selectOption('');
    await openMenu(page, 'manage');
    await expect(page.locator('#review-summary-panel')).toBeVisible();
  });

  test('a run still going behind the closed menu shows on its button', async ({ page }) => {
    await openUnit(page);
    const button = menuButton(page, 'manage');
    await expect(button).not.toHaveClass(/has-running/);
    // The badge as a started run paints it (setPipelineRunning, startApplyRender's poll).
    await page.locator('#pipeline-badge').evaluate((/** @type {HTMLElement} */ badge) => {
      badge.className = 'pipeline-status-badge running';
      badge.style.display = 'inline-block';
    });
    await expect(button).toHaveClass(/has-running/);
    await expect(button).toHaveAccessibleName('Umsjón (í gangi)');
  });

  test('one is open at a time, opening it moves no row, and a press outside closes it', async ({
    page,
  }) => {
    await openUnit(page);
    const before = await firstRowTop(page);
    for (const name of /** @type {const} */ (['search', 'filter', 'preview', 'manage'])) {
      await menuButton(page, name).click();
      await expect(menuPanel(page, name)).toBeVisible();
      await expect(menuButton(page, name)).toHaveAttribute('aria-expanded', 'true');
      await expect(page.locator('.tool-panel:visible')).toHaveCount(1);
      expect(await firstRowTop(page)).toBe(before);
    }
    await page.locator('#module-title').click();
    await expect(page.locator('.tool-panel:visible')).toHaveCount(0);
    await expect(menuButton(page, 'manage')).toHaveAttribute('aria-expanded', 'false');
  });

  test('Tab out of an open menu closes it', async ({ page }) => {
    await openUnit(page);
    await openMenu(page, 'preview');
    await page.locator('#preview-track').focus();
    await page.keyboard.press('Tab');
    await expect(menuPanel(page, 'preview')).toBeHidden();
  });

  test('Leita opens with the caret in the term lookup', async ({ page }) => {
    await openUnit(page);
    const panel = await openMenu(page, 'search');
    await expect(page.locator('#term-lookup')).toBeFocused();
    await expect(panel.locator('#concordance-q')).toBeVisible();
  });

  test('Escape closes the menu and leaves the unsaved text of an open box', async ({ page }) => {
    const data = await openUnit(page);
    const box = await typeInBox(page, data);
    await openMenu(page, 'preview');
    await box.evaluate((/** @type {HTMLElement} */ el) => el.focus({ preventScroll: true }));
    await openMenu(page, 'filter');
    await page.keyboard.press('Escape');
    await expect(menuPanel(page, 'filter')).toBeHidden();
    await expect(menuButton(page, 'filter')).toBeFocused();
    await expect(box).toBeVisible();
    await expect(box).toHaveValue('B1 óvistað');
  });

  test('a preview that fails after its menu was closed marks the button', async ({ page }) => {
    await openUnit(page);
    let release = () => {};
    const held = new Promise((resolve) => (release = () => resolve(undefined)));
    await page.route(`**${MODULE_URL}/preview**`, async (route) => {
      await held;
      await route.fulfill({ status: 500, contentType: 'application/json', body: '{}' });
    });
    await openMenu(page, 'preview');
    await page.locator('#btn-preview').click();
    await page.locator('#module-title').click();
    await expect(menuPanel(page, 'preview')).toBeHidden();
    await expect(menuButton(page, 'preview')).not.toHaveClass(/has-failure/);
    release();
    await expect(menuButton(page, 'preview')).toHaveClass(/has-failure/);
    await expect(menuButton(page, 'preview')).toHaveAccessibleName(/villa/i);
  });

  test('on a phone the page is no wider than the window, and each menu stands inside it', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openUnit(page);
    for (const name of /** @type {const} */ (['search', 'filter', 'preview', 'manage'])) {
      const box = await (await openMenu(page, name)).boundingBox();
      expect(box && box.x).toBeGreaterThanOrEqual(0);
      expect(box && box.x + box.width).toBeLessThanOrEqual(390);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390
    );
  });
});

test.describe('Sía: the counts are shortcuts', () => {
  /** Row 2 waits; row 3 was sent back and then approved; rows 4 and 5 are confirmed. @param {any[]} segs */
  const plan = (segs) => ({
    edits: {
      [segs[1].segmentId]: [editOf(segs[1], 'pending', '2026-12-20 01:00:00')],
      [segs[2].segmentId]: [
        editOf(segs[2], 'approved', '2026-12-20 02:00:00'),
        editOf(segs[2], 'rejected', '2026-12-20 01:00:00'),
      ],
    },
    acceptances: {
      [segs[3].segmentId]: { segment_id: segs[3].segmentId },
      [segs[4].segmentId]: { segment_id: segs[4].segmentId },
    },
  });

  test('each shows a count that is not zero, and pressing it shows that many rows', async ({
    page,
  }) => {
    await openUnit(page, { plan });
    const all = await rows(page).count();
    const panel = await openMenu(page, 'filter');
    const chips = panel.locator('button.stat-chip');
    // The row sent back was approved since, so no row waits under "hafnað" and no shortcut offers one.
    await expect(chips).toHaveText([
      /^2\s+breytingar$/,
      /^1\s+bíða$/,
      /^1\s+samþykkt$/,
      /^2\s+staðfest$/,
    ]);
    for (const [i, n] of [2, 1, 1, 2].entries()) {
      await openMenu(page, 'filter');
      await chips.nth(i).click();
      await expect(rows(page)).toHaveCount(n);
      await openMenu(page, 'filter');
      await expect(chips.nth(i)).toHaveAttribute('aria-pressed', 'true');
      await expect(panel.locator('button.stat-chip[aria-pressed="true"]')).toHaveCount(1);
    }
    await chips.nth(3).click(); // pressed again, it shows every row
    await expect(rows(page)).toHaveCount(all);
  });

  test('a filter in force shows on the closed button, and one press shows every row again', async ({
    page,
  }) => {
    await openUnit(page, { plan });
    const all = await rows(page).count();
    const button = menuButton(page, 'filter');
    await expect(button).toHaveText('Sía');
    await setFilter(page, 'type', 'title');
    await expect(button).toHaveText('Sía (1)');
    await setFilter(page, 'status', 'unedited');
    await expect(button).toHaveText('Sía (2)');
    await openMenu(page, 'filter');
    await page.locator('#btn-filter-clear').click();
    await expect(rows(page)).toHaveCount(all);
    await expect(button).toHaveText('Sía');
  });

  test('a link to the waiting edits opens with its filter shown on the button', async ({
    page,
  }) => {
    await openUnit(page, { plan, query: '&view=reviews' });
    await expect(rows(page)).toHaveCount(1);
    await expect(menuButton(page, 'filter')).toHaveText('Sía (1)');
  });
});
