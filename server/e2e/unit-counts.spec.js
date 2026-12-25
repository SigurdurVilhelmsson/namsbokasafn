// @ts-check
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pickEditableSegment } = require('./helpers/segments');

/**
 * IR-24 (interface design three, section 2 and build note 6): the section cards, the reader's chapters in the picker and
 * Heim's chapters show "12/202 bútar afgreiddir", from the numbers the unit's own bar counts by. In plain grey, with no
 * green, because a row sent back counts as handled too. The server's side is in server/__tests__/unitCounts.test.js.
 *
 * The first test runs on real data: in efnafraedi-2e's unit m68690, which no other spec touches, it saves one edit,
 * then reads the unit's card and the unit's own progress bar; the two must say the same. Chapter 1's units carry
 * committed study-freeze markers, so the save writes no MT edit-lock marker. Nothing here assumes a unit reads 0: a
 * unit nobody opened can show more, where "Beita víðar" has written.
 */
const UI = new Function(
  `${fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'ui-strings.js'), 'utf8')}; return UI;`
)();
const BOOK = 'efnafraedi-2e';
const IR24_ADMIN_ID = 88241;
const COUNT = /^(\d+)\/(\d+) bútar afgreiddir$/;

/** The colour a probe with the given style value gets on this page. @param {import('@playwright/test').Page} page @param {string} value */
const colourOf = (page, value) =>
  page.evaluate((v) => {
    const probe = document.createElement('span');
    probe.style.color = v;
    document.body.appendChild(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  }, value);

test.describe('IR-24: the cards show the count the unit shows', () => {
  test("a card's count is the unit's own count, in plain grey", async ({ page }) => {
    // This test writes an edit into a chemistry unit, so it writes as a user of its own (unused by every other spec).
    await loginAs(page, 'admin', IR24_ADMIN_ID, { username: 'test-admin-ir24' });
    const API = `/api/segment-editor/${BOOK}/1/m68690`;
    const picked = await pickEditableSegment(page.request, {
      book: BOOK,
      chapter: '1',
      moduleId: 'm68690',
      suffix: ` IR-24 ${Date.now()}`,
    });
    const saved = await page.request.post(`${API}/edit`, {
      data: {
        segmentId: picked.segmentId,
        originalContent: picked.originalContent,
        editedContent: picked.editedContent,
        category: 'accuracy',
        baseSha256: picked.baseSha256,
      },
    });
    expect(saved.status(), await saved.text()).toBe(200);

    await page.goto(`/editor?book=${BOOK}&chapter=1`);
    const card = page.locator('.module-card[data-module-id="m68690"]');
    await expect(card).toBeVisible({ timeout: 15000 });
    const count = card.locator('.module-count');
    await expect(count).toHaveText(COUNT);
    const shown = /** @type {string} */ (await count.textContent());
    expect(Number(COUNT.exec(shown)?.[1])).toBeGreaterThan(0);
    const colour = await count.evaluate((el) => getComputedStyle(el).color);
    expect(colour).toBe(await colourOf(page, 'var(--text-secondary)'));
    expect(colour).not.toBe(await colourOf(page, 'var(--success)'));

    await card.click();
    const [, handled, total] = /** @type {RegExpExecArray} */ (COUNT.exec(shown)).map(Number);
    await expect(page.locator('#module-progress-text')).toHaveText(
      UI.segmentEditor.remaining(total - handled, total),
      { timeout: 15000 }
    );
  });

  test('a list whose counts could not be read, and a unit with no rows, show no count', async ({
    page,
  }) => {
    await page.route(`**/api/segment-editor/${BOOK}/1`, async (route) => {
      const body = await (await route.fetch()).json();
      for (const m of body.modules) {
        delete m.handled;
        delete m.total;
      }
      body.modules[0].handled = 0;
      body.modules[0].total = 0;
      await route.fulfill({ json: body });
    });
    await loginAs(page, 'admin');
    await page.goto(`/editor?book=${BOOK}&chapter=1`);
    await expect(page.locator('.module-card').first()).toBeVisible({ timeout: 15000 });
    expect(await page.locator('.module-card').count()).toBeGreaterThan(1);
    await expect(page.locator('.module-card .module-count')).toHaveCount(0);
  });
});

test.describe("IR-24: the reader's chapters in the editor's picker show the same count", () => {
  test("a chapter's card shows the sum of its units, as Heim does", async ({ page }) => {
    await loginAs(page, 'editor', 90301, { username: 'e2e-heim-editor' });
    await page.goto('/editor');
    const card = page.locator('#my-chapters a.chapter-card');
    await expect(card).toHaveCount(1);
    const { modules } = await (await page.request.get(`/api/segment-editor/${BOOK}/5`)).json();
    const sum = (/** @type {'handled'|'total'} */ k) =>
      modules.reduce((/** @type {number} */ s, /** @type {any} */ m) => s + m[k], 0);
    expect(sum('total')).toBeGreaterThan(0);
    const count = card.locator('.chapter-card-count');
    await expect(count).toHaveText(UI.segmentEditor.progress(sum('handled'), sum('total')));
    const colour = await count.evaluate((el) => getComputedStyle(el).color);
    expect(colour).toBe(await colourOf(page, 'var(--text-secondary)'));
  });

  test('a chapter whose count could not be read shows none', async ({ page }) => {
    await loginAs(page, 'editor', 90301, { username: 'e2e-heim-editor' });
    await page.route('**/api/my-work/chapters', async (route) => {
      const body = await (await route.fetch()).json();
      for (const c of body.chapters) {
        delete c.handled;
        delete c.total;
      }
      await route.fulfill({ json: body });
    });
    await page.goto('/editor');
    await expect(page.locator('#my-chapters a.chapter-card')).toHaveCount(1);
    await expect(page.locator('.chapter-card-count')).toHaveCount(0);
  });
});

test.describe("IR-24: Heim's chapters show their title and their count", () => {
  test("a chapter's line carries the chapter box's title and the sum of its cards", async ({
    page,
  }) => {
    // The editor seeded with chapter 5 (seed-fixture.js, provider id 90301).
    await loginAs(page, 'editor', 90301);
    const answered = page.waitForResponse((r) => r.url().endsWith('/api/my-work/today'));
    await page.goto('/');
    const response = await answered;
    expect(response.status()).toBe(200);
    const today = await response.json();
    const assigned = today.assignedChapters.find((/** @type {any} */ c) => c.chapter === 5);

    const { chapters } = await (
      await page.request.get(`/api/segment-editor/${BOOK}/chapters`)
    ).json();
    const five = chapters.find((/** @type {any} */ c) => c.chapter === 5);
    const { modules } = await (await page.request.get(`/api/segment-editor/${BOOK}/5`)).json();
    const handled = modules.reduce(
      (/** @type {number} */ s, /** @type {any} */ m) => s + m.handled,
      0
    );
    const total = modules.reduce((/** @type {number} */ s, /** @type {any} */ m) => s + m.total, 0);

    const line = page.locator('#my-chapters-list a.up-next-item');
    await expect(line).toHaveCount(1);
    await expect(line.locator('.item-title')).toHaveText(
      `${assigned.bookLabel} · Kafli 5 — ${five.titleIs || five.title}`
    );
    const count = line.locator('.item-count');
    await expect(count).toHaveText(UI.segmentEditor.progress(handled, total));
    const colour = await count.evaluate((el) => getComputedStyle(el).color);
    expect(colour).toBe(await colourOf(page, 'var(--text-secondary)'));
  });

  test('a title is text: shown as written; a chapter without the new fields reads as before', async ({
    page,
  }) => {
    const planted = '<img src=x onerror="window.__ir24=1">"[[b:x]]';
    await loginAs(page, 'editor', 90301);
    await page.route('**/api/my-work/today', async (route) => {
      const body = await (await route.fetch()).json();
      body.assignedChapters = [
        {
          book: BOOK,
          bookLabel: 'Efnafræði',
          chapter: 5,
          editorUrl: '/editor',
          title: planted,
          handled: 12,
          total: 202,
        },
        {
          book: BOOK,
          bookLabel: 'Efnafræði',
          chapter: -1,
          editorUrl: '/editor',
          title: 'Viðaukar',
          handled: 0,
          total: 9,
        },
        { book: BOOK, bookLabel: 'Efnafræði', chapter: 2, editorUrl: '/editor' },
      ];
      await route.fulfill({ json: body });
    });
    await page.goto('/');
    const lines = page.locator('#my-chapters-list a.up-next-item');
    await expect(lines).toHaveCount(3);
    await expect(lines.nth(0).locator('.item-title')).toHaveText(
      `Efnafræði · Kafli 5 — ${planted}`
    );
    await expect(lines.nth(0).locator('.item-count')).toHaveText('12/202 bútar afgreiddir');
    await expect(lines.nth(0).locator('img')).toHaveCount(0);
    expect(await page.evaluate(() => /** @type {any} */ (window).__ir24)).toBeUndefined();
    await expect(lines.nth(1).locator('.item-title')).toHaveText('Efnafræði · Viðaukar');
    await expect(lines.nth(1).locator('.item-count')).toHaveText('0/9 bútar afgreiddir');
    await expect(lines.nth(2).locator('.item-title')).toHaveText('Efnafræði · Kafli 2');
    await expect(lines.nth(2).locator('.item-count')).toHaveCount(0);
  });
});
