// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');
const { openMore } = require('./helpers/edit-box');

/**
 * Segment editor workflow tests.
 *
 * Tests the core segment editing flow:
 * - Page loads with chapter/module selectors
 * - Module list appears for a known book/chapter
 * - Segment table renders when a module is loaded
 */

test.describe('Segment editor', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'admin');
  });

  test('editor page loads with book selector', async ({ page }) => {
    await page.goto('/editor');
    await page.waitForLoadState('networkidle');

    // Should have book and chapter selects
    const bookSelect = page.locator('#book-select, select').first();
    await expect(bookSelect).toBeVisible();
  });

  test('selecting a book populates chapter dropdown', async ({ page }) => {
    await page.goto('/editor');
    // The page opens on a book by itself and loads that book's chapters. That request has to land before the list
    // is emptied below, or its answer would refill it.
    await page.waitForLoadState('networkidle');

    // The book list. This used to sit in an `if (visible)`: a page without it skipped the body and still passed.
    const bookSelect = page.locator('#book-select');
    const chapterSelect = page.locator('#chapter-select');
    await expect(bookSelect).toBeVisible();
    const chapterValues = () =>
      chapterSelect.locator('option').evaluateAll((options) => options.map((o) => o.value));

    // What the list should come to hold: the book's chapters, asked for here and not through the page.
    const answer = await page.request.get('/api/segment-editor/efnafraedi-2e/chapters');
    const chapters = (await answer.json()).chapters.map((ch) => String(ch.chapter));
    // The book has chapters, so an empty list below is the page's doing, not the book's.
    expect(chapters.length).toBeGreaterThan(0);

    // For an admin the page opens on the fixture book with its chapter already listed, so the old check, "more
    // than one option", held before any book was selected, and on a page that listed another book's chapters or
    // only the first one. Start from no book, so that what is read at the end was put there by the selection.
    await bookSelect.selectOption({ index: 0 });
    await expect(chapterSelect).toBeDisabled();
    await expect.poll(chapterValues).toEqual(['']);

    await bookSelect.selectOption('efnafraedi-2e');

    // Chapters load via an async fetch after the book is selected, so this polls until the list matches; a
    // one-shot read raced the fetch and flaked on slow CI runners.
    await expect(chapterSelect).toBeEnabled();
    await expect.poll(chapterValues, { timeout: 10000 }).toEqual(['', ...chapters]);
  });

  test('loading a chapter shows module list', async ({ page }) => {
    await page.goto('/editor');
    // The page opens on a book by itself and loads that book's chapters. That request has to land before the list
    // is emptied below, or its answer would refill it.
    await page.waitForLoadState('networkidle');

    // The book list. This used to sit in an `if (visible)`: a page without it skipped the body and still passed.
    const bookSelect = page.locator('#book-select');
    const chapterSelect = page.locator('#chapter-select');
    await expect(bookSelect).toBeVisible();
    const chapterValues = () =>
      chapterSelect.locator('option').evaluateAll((options) => options.map((o) => o.value));

    // Start from no book, as the chapter-list case does. For an admin the page opens on the fixture book with its
    // chapter listed, so a page that ignored the selection below would still offer a chapter, and its modules.
    await bookSelect.selectOption({ index: 0 });
    await expect(chapterSelect).toBeDisabled();
    await expect.poll(chapterValues).toEqual(['']);

    await bookSelect.selectOption('efnafraedi-2e');
    await expect(chapterSelect).toBeEnabled();

    // The first chapter listed (usually "1"). Its value used to be read inside `if (firstValue)`, so a list whose
    // options carried no value skipped the rest and the case passed; and a list that never loaded was only caught
    // by the whole test running out of time.
    const firstChapter = chapterSelect.locator('option:not([value=""])').first();
    await expect(firstChapter).toBeAttached({ timeout: 10000 });
    const firstValue = await firstChapter.getAttribute('value');
    expect(firstValue).toBeTruthy();

    // What the list should come to hold: the chapter's modules, asked for here and not through the page.
    const answer = await page.request.get(`/api/segment-editor/efnafraedi-2e/${firstValue}`);
    const moduleIds = (await answer.json()).modules.map((module) => module.moduleId);
    // The chapter has modules, so an empty list below is the page's doing, not the chapter's.
    expect(moduleIds.length).toBeGreaterThan(0);

    // No card is shown before a chapter is selected, so the cards read below were put there by the selection.
    const cards = page.locator('.module-card');
    await expect(cards).toHaveCount(0);

    await chapterSelect.selectOption(firstValue);

    // One card per module of the chapter, in the server's order. Each card names its module at the start of its
    // title ("m68663 — Smelltu til að opna"). The check used to be that some card, or a list element this page
    // does not have, was visible: it passed on a page that showed one module, another chapter's, or the right
    // ones in the wrong order.
    const idsShown = () =>
      cards.evaluateAll((shown) =>
        shown.map((card) => (card.getAttribute('title') || '').split(' — ')[0])
      );
    await expect.poll(idsShown, { timeout: 10000 }).toEqual(moduleIds);
    // A comparison of attributes also holds for cards in a hidden list, so a card must be seen too.
    await expect(cards.first()).toBeVisible();
  });

  test('no console errors during editor interaction', async ({ page }) => {
    const errors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.goto('/editor');
    await page.waitForLoadState('networkidle');

    // Give scripts time to initialize
    await page.waitForTimeout(1000);

    expect(errors).toEqual([]);
  });
});

/** Load the first module of efnafraedi-2e ch01 and open the first edit panel. */
async function openFirstEditor(page) {
  await page.goto('/editor');
  await page.waitForLoadState('networkidle');
  await page.locator('#book-select').selectOption('efnafraedi-2e');
  const chapterSelect = page.locator('#chapter-select');
  await expect(chapterSelect).toBeVisible({ timeout: 5000 });
  await expect
    .poll(() => chapterSelect.locator('option').count(), { timeout: 10000 })
    .toBeGreaterThan(1);
  const firstCh = await chapterSelect
    .locator('option:not([value=""])')
    .first()
    .getAttribute('value');
  await chapterSelect.selectOption(firstCh);
  await page.locator('.module-card').first().click();
  await expect(page.locator('.segment-row').first()).toBeVisible({ timeout: 10000 });
  await pressInRow(page.locator('.btn-edit').first());
  await expect(page.locator('.edit-panel.active textarea').first()).toBeVisible({ timeout: 5000 });
}

test.describe('B-4 marker overlay', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'admin');
  });

  test('opening the editor renders a marker backdrop that tracks input', async ({ page }) => {
    await openFirstEditor(page);
    const ta = page.locator('.edit-panel.active textarea').first();
    const wrap = ta.locator('xpath=ancestor::div[contains(@class,"editor-overlay-wrap")]');
    const backdrop = wrap.locator('.marker-backdrop');
    await expect(backdrop).toHaveCount(1);
    await ta.fill('próf [[MATH:1]] texti');
    await ta.dispatchEvent('input');
    await expect(backdrop.locator('.marker-hl-atom')).toHaveText('[[MATH:1]]');
  });
});

test.describe('B-4 Endurstilla revert button', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'admin');
  });

  test('Endurstilla reverts dirty content and keeps the panel open', async ({ page }) => {
    await openFirstEditor(page);
    const panel = page.locator('.edit-panel.active').first();
    const ta = panel.locator('textarea');
    const original = await ta.inputValue();
    await ta.fill(original + ' BREYTING-XYZ');
    await ta.dispatchEvent('input');
    // Endurstilla asks before it throws changed text away (unsaved-text.spec.js, ED-04); OK reverts.
    const asked = [];
    page.once('dialog', (d) => {
      asked.push(d.message());
      d.accept().catch(() => {});
    });
    await openMore(page.locator('#segments-body tr.editing'));
    await panel.locator('.btn-revert').click();
    await expect(ta).toHaveValue(original);
    expect(asked).toHaveLength(1);
    await expect(panel).toBeVisible(); // panel stays open
  });
});

test.describe('B-4 renderMarkdownPreview bracket/brace family', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'admin');
    await page.goto('/editor');
    await page.waitForLoadState('domcontentloaded');
  });

  const render = (page, s) => page.evaluate((x) => window.renderMarkdownPreview(x), s);

  test('renders [[sub:]] and [[sup:]] as sub/sup', async ({ page }) => {
    expect(await render(page, 'H[[sub:2]]O')).toContain('<sub>2</sub>');
    expect(await render(page, 'Ca[[sup:2+]]')).toContain('<sup>2+</sup>');
  });

  test('renders [[i:]] and [[b:]] as em/strong', async ({ page }) => {
    expect(await render(page, '[[i:orð]]')).toContain('<em>orð</em>');
    expect(await render(page, '[[b:orð]]')).toContain('<strong>orð</strong>');
  });

  test('renders [[xref:text|id]] keeping the display text', async ({ page }) => {
    const out = await render(page, '[[xref:Mynd 5.2|CNX_Chem_05_02]]');
    expect(out).toContain('Mynd 5.2');
    expect(out).not.toContain('[[xref:'); // not raw
  });

  test('renders {{term}} and {{fn}} without leaving raw braces', async ({ page }) => {
    expect(await render(page, '{{term}}atóm{{/term}}')).not.toContain('{{term}}');
    expect(await render(page, '{{fn}}nóta{{/fn}}')).not.toContain('{{fn}}');
  });

  test('does not leave a no-text [[xref:id]] raw (ordering safe)', async ({ page }) => {
    const out = await render(page, 'Sjá [[xref:fs-idm222]] hér');
    expect(out).not.toContain('[[xref:fs-idm222]]');
  });

  test('EN pane renders the bracket family (not raw) like the IS pane', async ({ page }) => {
    // load a module without opening the edit panel
    await page.locator('#book-select').selectOption('efnafraedi-2e');
    const chapterSelect = page.locator('#chapter-select');
    await expect(chapterSelect).toBeVisible({ timeout: 5000 });
    await expect
      .poll(() => chapterSelect.locator('option').count(), { timeout: 10000 })
      .toBeGreaterThan(1);
    const firstCh = await chapterSelect
      .locator('option:not([value=""])')
      .first()
      .getAttribute('value');
    await chapterSelect.selectOption(firstCh);
    await page.locator('.module-card').first().click();
    await expect(page.locator('.segment-row').first()).toBeVisible({ timeout: 10000 });
    const joined = (await page.locator('.col-en').allInnerTexts()).join('\n');
    // ch01 EN content contains [[i:]] and [[MATH:]]; after rendering, the raw
    // bracket prefixes must not appear as literal text in the EN column.
    expect(joined).not.toContain('[[i:');
    expect(joined).not.toContain('[[sub:');
  });
});

test.describe('B-4 save-block revert hint', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'admin');
  });

  test('corrupting a structural marker shows a block message with a revert hint', async ({
    page,
  }) => {
    // Load m68667 from efnafraedi-2e ch01 — corpus-confirmed to have [[MATH:N]] segments.
    await page.goto('/editor');
    await page.waitForLoadState('networkidle');
    await page.locator('#book-select').selectOption('efnafraedi-2e');
    const chapterSelect = page.locator('#chapter-select');
    await expect(chapterSelect).toBeVisible({ timeout: 5000 });
    await expect
      .poll(() => chapterSelect.locator('option').count(), { timeout: 10000 })
      .toBeGreaterThan(1);
    // ch01 is the first option
    const firstCh = await chapterSelect
      .locator('option:not([value=""])')
      .first()
      .getAttribute('value');
    await chapterSelect.selectOption(firstCh);
    // Open m68667 specifically (has [[MATH:N]] markers)
    await page.locator('.module-card[title^="m68667"]').click();
    await expect(page.locator('.segment-row').first()).toBeVisible({ timeout: 10000 });

    // Find a segment row whose EN cell renders a math placeholder — guaranteed in m68667
    const mathRow = page
      .locator('.segment-row')
      .filter({ has: page.locator('.col-en .math-placeholder') })
      .first();
    await expect(mathRow).toBeVisible({ timeout: 5000 });

    // Open its edit panel
    await pressInRow(mathRow.locator('.btn-edit'));
    const panel = mathRow.locator('.edit-panel.active');
    await expect(panel.locator('textarea')).toBeVisible({ timeout: 5000 });

    // Replace IS content with text that omits the [[MATH:N]] marker
    const ta = panel.locator('textarea');
    await ta.fill('texti án stærðfræðimerkis');
    await ta.dispatchEvent('input');

    // Every dialog, from before Vista: the block is a notice in the page now (§C307 A2), and opens none.
    const dialogs = [];
    page.on('dialog', (d) => {
      dialogs.push(d.message());
      d.accept().catch(() => {});
    });
    await panel.locator('.btn-primary').click();

    // The block MUST have fired (m68667 has [[MATH:N]] markers that are required)
    const block = page.locator('#toast-container .toast-error', { hasText: 'Ekki hægt að vista' });
    await expect(block).toBeVisible();
    await expect(block).toContainText('Endurstilla');
    expect(dialogs).toEqual([]);
  });
});

test.describe('B-1 Icelandic section title in editor header', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'admin');
  });

  test('module GET returns the translated section title', async ({ page }) => {
    // m68664 (efnafraedi-2e ch01) has a translated title segment: "Efnafræði í samhengi"
    const res = await page.request.get('/api/segment-editor/efnafraedi-2e/1/m68664');
    expect(res.ok()).toBe(true);
    const body = await res.json();
    expect(body.titleIs).toBe('Efnafræði í samhengi');
  });

  test('editor header shows the Icelandic title, not the module id', async ({ page }) => {
    await page.goto('/editor');
    await page.waitForLoadState('networkidle');
    await page.locator('#book-select').selectOption('efnafraedi-2e');
    const chapterSelect = page.locator('#chapter-select');
    await expect(chapterSelect).toBeVisible({ timeout: 5000 });
    await expect
      .poll(() => chapterSelect.locator('option').count(), { timeout: 10000 })
      .toBeGreaterThan(1);
    await chapterSelect.selectOption('1');
    // Open the m68664 module card specifically
    await page.locator('.module-card[data-module-id="m68664"]').click();
    await expect(page.locator('#module-title')).toContainText('Efnafræði í samhengi', {
      timeout: 10000,
    });
    await expect(page.locator('#module-title')).not.toContainText('Chemistry in Context');
  });
});

test.describe('E2E fixture book', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'admin');
  });

  test('fixture book module loads with segments', async ({ page }) => {
    const res = await page.request.get('/api/segment-editor/__e2e-fixture__/1/m68664');
    expect(res.ok()).toBe(true);
    const body = await res.json();
    expect(body.moduleId).toBe('m68664');
    expect(Array.isArray(body.segments)).toBe(true);
    expect(body.segments.length).toBeGreaterThan(0);
  });
});

test.describe('O segment propagation', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'admin');
  });

  test('preview returns occurrences for a recurring objectives intro', async ({ page }) => {
    // m68664 ch01 segment auto-2 is the "By the end of this section…" abstract,
    // which recurs across chapter intro modules.
    const res = await page.request.get(
      '/api/segment-editor/efnafraedi-2e/1/m68664/propagation-preview?segmentId=' +
        encodeURIComponent('m68664:abstract:auto-2')
    );
    expect(res.ok()).toBe(true);
    const body = await res.json();
    expect(body).toHaveProperty('eligible');
    expect(body).toHaveProperty('skipped');
    expect(Array.isArray(body.eligible)).toBe(true);
    // the EN recurs, so at least one occurrence (eligible or skipped) exists
    expect(body.eligible.length + body.skipped.length).toBeGreaterThan(0);
  });

  test('preview classifies against saved pending edit, not stale file text (bug O-crit)', async ({
    page,
  }) => {
    // Discriminating regression test for the critical bug: preview used seg.is
    // (file text) while propagate used the saved pending edit.  When the editor
    // saves a unique translation the file is NOT updated, so preview would see
    // every occurrence as already-matches (if file text matched) or conflict
    // (if a prior E2E propagate run left pending edits).  Either way eligible=0.
    // After the fix, preview reads the latest non-rejected edit from the SOURCE
    // segment, so occurrences that differ from that text become eligible.
    //
    // ORDERING NOTE: this test must run BEFORE the "propagate endpoint" sibling
    // below.  The propagate test writes [e2e-propagation-test] pending edits onto
    // all occurrence segments; once those edits exist, occurrences classify as
    // 'conflict' (not 'eligible') and this test would see eligible=0.  With a
    // fresh throwaway DB per run there are no cross-run leftovers, but within-run
    // ordering still matters.

    const uniqueText = `Markmiðstexti ${Date.now()}`;

    // G1.1: the save echoes the served base hash (§5.6), so take it from a module GET, since
    // this test posts with no prior load.
    const modRes = await page.request.get('/api/segment-editor/efnafraedi-2e/1/m68664');
    expect(modRes.ok()).toBe(true);
    const source = (await modRes.json()).segments.find(
      (s) => s.segmentId === 'm68664:abstract:auto-2'
    );
    expect(source?.baseSha256).toMatch(/^[0-9a-f]{64}$/);

    // Step 1: save a unique translation as a pending edit on the SOURCE segment.
    const editRes = await page.request.post('/api/segment-editor/efnafraedi-2e/1/m68664/edit', {
      data: {
        segmentId: 'm68664:abstract:auto-2',
        originalContent: '',
        editedContent: uniqueText,
        category: 'readability',
        editorNote: 'e2e-critfix-O',
        baseSha256: source.baseSha256,
      },
    });
    expect(editRes.ok(), `edit POST failed: ${editRes.status()}`).toBe(true);

    // T4 end to end: the client's originalContent ('') is ignored; the server stores its own
    // base (§5.6 step 6).
    const saved = (
      await (await page.request.get('/api/segment-editor/efnafraedi-2e/1/m68664')).json()
    ).edits['m68664:abstract:auto-2'].find((e) => e.edited_content === uniqueText);
    expect(saved.original_content).toBe(source.is);

    // Step 2: fetch propagation preview — must see eligible > 0.
    // Under the bug: propagatedText = seg.is (stale file text, e.g. "Í lok þessa
    //   kafla…"); occurrence currentIs also = that stale text → already-matches →
    //   eligible = 0.
    // After the fix: propagatedText = latestEditedText = uniqueText (the just-saved
    //   pending edit); occurrence currentIs = stale file text → eligible → eligible > 0.
    const previewRes = await page.request.get(
      '/api/segment-editor/efnafraedi-2e/1/m68664/propagation-preview?segmentId=' +
        encodeURIComponent('m68664:abstract:auto-2')
    );
    expect(previewRes.ok(), `preview GET failed: ${previewRes.status()}`).toBe(true);
    const preview = await previewRes.json();

    expect(Array.isArray(preview.eligible), 'eligible must be an array').toBe(true);
    expect(Array.isArray(preview.skipped), 'skipped must be an array').toBe(true);

    // The unique text (per-run timestamp) cannot appear in ANY occurrence's file
    // text.  Therefore every occurrence must be eligible — none already-matches.
    //
    // Under the bug: propagatedText = seg.is (stale file text, shared by many
    //   occurrences) → occurrences whose IS text equals the stale source text
    //   classify as already-matches instead of eligible.
    // After the fix: propagatedText = latestEditedText (the unique saved edit) →
    //   no occurrence can match → ALL occurrences are eligible (or conflict if a
    //   prior test left a different pending edit, but none here after cleanup).
    const alreadyMatches = preview.skipped.filter((s) => s.reason === 'already-matches');
    expect(
      alreadyMatches.length,
      `expected 0 already-matches but got ${alreadyMatches.length} — ` +
        `bug present: preview used stale file text so occurrences sharing the old IS text were skipped`
    ).toBe(0);
    // And at least some eligible (sanity: the EN recurs across the book).
    expect(preview.eligible.length, `expected eligible > 0 but got 0`).toBeGreaterThan(0);
  });

  test('propagate endpoint is wired end-to-end and returns created/skipped', async ({ page }) => {
    // End-to-end wiring check. The deterministic "creates edits for eligible /
    // skips conflicts" logic is covered by propagationService unit tests; this
    // asserts the route is reachable and returns the right shape regardless of
    // current DB state (eligible counts vary within a run — assert the contract,
    // not a count, so it never silently skips).
    // NOTE: this test writes [e2e-propagation-test] pending edits onto occurrence
    // segments, making them 'conflict' for subsequent previews.  It runs LAST
    // within this describe block deliberately (see O-crit test above).
    const res = await page.request.post('/api/segment-editor/efnafraedi-2e/1/m68664/propagate', {
      data: {
        segmentId: 'm68664:abstract:auto-2',
        editedContent: 'Þegar þú hefur lokið þessum hluta [e2e-propagation-test]',
        category: 'readability',
      },
    });
    expect(res.ok()).toBe(true);
    const body = await res.json();
    expect(Array.isArray(body.created)).toBe(true);
    expect(Array.isArray(body.skipped)).toBe(true);
    // Every occurrence is accounted for as either created or skipped.
    expect(body.created.length + body.skipped.length).toBeGreaterThan(0);
  });
});

test.describe('§0.1 live-preview guards', () => {
  test('§0.1a preview of a real module renders expected HTML', async ({ page }) => {
    await loginAs(page, 'editor');
    const resp = await page.request.get('/api/segment-editor/efnafraedi-2e/1/m68664/preview');
    // m68664.cnxml (mt-preview track) is tracked in git, so it exists on any
    // fresh clone — hard-pin 200, not just "not 400" (that also passed for a
    // broken-renderer 500). Confirm the body is genuinely rendered HTML, not
    // just a 200 with an empty/error payload.
    expect(resp.status()).toBe(200);
    expect(resp.headers()['content-type']).toContain('text/html');
    const body = await resp.text();
    expect(body).toContain('<article class="cnx-module');
    expect(body).toContain('data-module-id="m68664"');
  });

  test('§0.1b traversal track query is rejected 400', async ({ page }) => {
    await loginAs(page, 'editor');
    const resp = await page.request.get(
      '/api/segment-editor/efnafraedi-2e/1/m68664/preview?track=..%2F..%2F..%2Fetc%2Fpasswd'
    );
    expect(resp.status()).toBe(400);
  });

  test('§0.1c malformed module id is rejected 400', async ({ page }) => {
    await loginAs(page, 'editor');
    const resp = await page.request.get('/api/segment-editor/efnafraedi-2e/1/m123/preview');
    expect(resp.status()).toBe(400); // fails ^(m\d{5}|chapter-metadata)$
  });
});

// IA-10 (editor part, §C218 Task 6): the filter selects and the publication-track select have accessible names, and a
// row's two text boxes (.segment-content, which scroll past 200px) are reachable by keyboard. The static pin is
// server/__tests__/editorA11yNames.test.js.
test.describe('IA-10 accessible names and keyboard reach', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'admin');
    // A section module with many rows (the chapter's first card, its metadata, has too few for a next row). Read only.
    await page.goto('/editor?book=efnafraedi-2e&chapter=1&module=m68664');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('.segment-row').nth(1)).toBeVisible({ timeout: 10000 });
  });

  /**
   * The id suffix (cssId) of the first row whose last control is its Breyta button, whose Icelandic text holds no
   * clickable control, and which has a row after it; and that next row's suffix.
   * @returns {Promise<{seg: string, next: string}>}
   */
  async function pickRow(page) {
    const found = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('#segments-body tr.segment-row')];
      const tr = rows.find((r) => {
        const is = r.querySelector('.col-is .segment-content');
        const controls = [
          ...r.querySelectorAll(
            '.row-actions button, .row-actions a[href], .row-actions [tabindex]'
          ),
        ];
        return (
          controls.length > 0 &&
          controls[controls.length - 1].matches('.btn-edit') &&
          is &&
          is.textContent.trim() &&
          !is.querySelector('[data-action]') &&
          r.nextElementSibling &&
          r.nextElementSibling.matches('tr.segment-row')
        );
      });
      return tr
        ? { seg: tr.id.slice('row-'.length), next: tr.nextElementSibling.id.slice('row-'.length) }
        : null;
    });
    expect(found).toBeTruthy();
    return /** @type {{seg: string, next: string}} */ (found);
  }

  test('the three filter selects are named by their visible labels', async ({ page }) => {
    await expect(page.getByLabel('Sýna:', { exact: true })).toHaveAttribute('id', 'filter-type');
    await expect(page.getByLabel('Staða:', { exact: true })).toHaveAttribute('id', 'filter-status');
    await expect(page.getByLabel('Flokkur:', { exact: true })).toHaveAttribute(
      'id',
      'filter-category'
    );
  });

  test('the publication-track select is named "Útgáfa til forskoðunar"', async ({ page }) => {
    await expect(page.getByLabel('Útgáfa til forskoðunar', { exact: true })).toHaveAttribute(
      'id',
      'preview-track'
    );
  });

  test("Tab from a row's English text reaches its Icelandic text", async ({ page }) => {
    const { seg } = await pickRow(page);
    const en = page.locator(`[id="row-${seg}"] .col-en .segment-content`);
    await en.focus();
    await expect(en).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator(`[id="is-${seg}"]`)).toBeFocused();
  });

  test("Tab from a row's last control reaches the next row's English text", async ({ page }) => {
    const { seg, next } = await pickRow(page);
    const breyta = page.locator(`[id="row-${seg}"] .row-actions .btn-edit`);
    await page.locator(`[id="row-${seg}"]`).hover(); // a closed row's buttons are hidden, and take no focus (§C307 B3)
    await breyta.focus();
    await expect(breyta).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator(`[id="row-${next}"] .col-en .segment-content`)).toBeFocused();
  });

  // Review Focus 1 (ruling R13): a "behaviour unchanged" pin, not a RED test. Clicking a row's Icelandic text has
  // never opened its edit box (measured on main before this change: no pane opens and the focus goes to the page);
  // only Breyta does. With tabindex="0" the click now focuses the text box itself. This pin is expected to pass
  // before and after that change: it is here so that a future click-to-edit, or a focus side effect that lands in a
  // text area, cannot slip in unnoticed. Click-to-edit would be new behaviour and needs the lead's ruling.
  test("clicking a row's Icelandic text opens no edit box; its Breyta does (control)", async ({
    page,
  }) => {
    const { seg } = await pickRow(page);
    const panes = page.locator('#segments-body .edit-panel.active');
    await expect(panes).toHaveCount(0);
    await page.locator(`[id="is-${seg}"]`).click({ position: { x: 3, y: 3 } });
    // This null catches an opener that runs synchronously in the click: toHaveCount(0) passes at its first poll, so
    // an edit box opened later (after a fetch, a timer) would slip past it.
    await expect(panes).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('TEXTAREA');

    // Control: on the same page, the same row's Breyta opens its edit box with the focus in its textarea, and the
    // locator the null above used counts it.
    await pressInRow(page.locator(`[id="row-${seg}"] .row-actions .btn-edit`));
    await expect(panes).toHaveCount(1);
    await expect(page.locator(`[id="edit-${seg}"]`)).toHaveClass(/\bactive\b/);
    await expect(page.locator(`[id="textarea-${seg}"]`)).toBeFocused();
  });
});
