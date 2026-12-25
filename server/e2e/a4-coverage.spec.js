// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');
const { closeMenu, menuButton, openMenu } = require('./helpers/toolbar');
const { answerMayWrite } = require('./helpers/unit-answer');

/**
 * A4 manual-QA coverage — automated regression tests for the checklist items
 * in docs/plans/2026-06-10-qa-checklist.md that are cheap to pin as E2E.
 *
 * §0.4a — stored XSS in a terminology `source` renders inert.
 *
 * `source` is free text: the create-term UI only offers it via a fixed
 * `<select>` (server/views/terminology.html), but the API applies no
 * server-side enum restriction (see createTerm/addTranslation in
 * server/services/terminologyService.js) — so an arbitrary string, including
 * markup, lands in the DB unmodified. The real render surface is the
 * terminology list: `searchTerms()` builds each `.term-card` and inserts
 * `formatSource(primarySource)` (server/views/terminology.html) into
 * `.term-source`'s innerHTML; `formatSource` delegates unknown values to the
 * shared `escapeHtml` (server/public/js/htmlUtils.js). This test proves that
 * path renders the payload as inert escaped text — never as a live element —
 * by both reading the actual rendered DOM and probing the render helper
 * directly.
 */
test.describe('§0.4a stored-XSS in a term source renders inert', () => {
  const uid = `e2e-xss-${Date.now()}`;
  const PAYLOAD = `</script><img src=x onerror="window.__xss_fired=true">`;
  let termId;

  test.afterEach(async ({ page }) => {
    if (termId) {
      try {
        await page.request.delete(`/api/terminology/${termId}`);
      } catch {
        /* best effort cleanup */
      }
      termId = null;
    }
  });

  test('§0.4a payload in source is escaped, no script executes', async ({ page }) => {
    await loginAs(page, 'admin');

    // Create a term whose translation `source` carries the XSS payload —
    // only reachable via the API (the UI's own form is a closed <select>).
    const res = await page.request.post('/api/terminology/', {
      data: {
        english: `${uid}-en`,
        icelandic: `${uid}-is`,
        source: PAYLOAD,
        subjects: ['chemistry'],
      },
    });
    expect(res.status()).toBe(201);
    termId = (await res.json()).term.id;

    let dialogFired = false;
    page.on('dialog', async (d) => {
      dialogFired = true;
      await d.dismiss();
    });

    // Load the real terminology list page — the actual render surface for
    // `source` (searchTerms() -> formatSource() -> escapeHtml() -> .term-source).
    await page.goto('/terminology');
    await page.waitForLoadState('networkidle');

    // Search for the created term so it appears in #terms-body.
    await page.fill('#search-input', `${uid}-en`);
    await page.click('.search-section .btn-primary');

    const card = page.locator('.term-card', { hasText: `${uid}-en` });
    await expect(card).toBeVisible();

    const sourceEl = card.locator('.term-source');
    await expect(sourceEl).toBeVisible();

    // Rendered as inert text: the raw markup shows up escaped, not as a live <img>.
    const sourceHtml = await sourceEl.innerHTML();
    expect(sourceHtml).not.toContain('<img');
    expect(sourceHtml).toContain('&lt;'); // proof of escaping
    // No actual <img> element was created inside the rendered source cell.
    await expect(sourceEl.locator('img')).toHaveCount(0);

    // Direct probe of the render helper too (same escaping the list uses on
    // this page; formatSource is defined in terminology.html's inline script
    // and falls through to escapeHtml for unmapped source values).
    const rendered = await page.evaluate((src) => {
      const fn = window.formatSource || window.escapeHtml;
      return fn ? fn(src) : null;
    }, PAYLOAD);
    expect(rendered, 'client render helper must exist').not.toBeNull();
    expect(rendered).not.toContain('<img');
    expect(rendered).toContain('&lt;');

    // No side effects: the injected script never ran, no dialog was spawned.
    expect(await page.evaluate(() => window.__xss_fired)).toBeFalsy();
    expect(dialogFired).toBe(false);
  });
});

/**
 * §5a — page-auth: an anonymous browser hitting `/admin` (requirePageAuth →
 * ADMIN, server/routes/views.js) must be redirected to `/login` server-side
 * before any admin markup is ever sent — never a client-side-only guard that
 * flashes the admin shell before redirecting.
 *
 * §sweep — a console-error tripwire across the main authenticated editor
 * surfaces. Any `pageerror` or `console.error` here is a genuine page bug the
 * manual QA sweep would have caught; the assertion must not be weakened to
 * paper over a real finding.
 */
test.describe('§5a page-auth + console sweep', () => {
  test('§5a anon /admin redirects to login, no admin DOM painted', async ({ browser }) => {
    const context = await browser.newContext({ baseURL: 'http://localhost:3456' });

    // Transport-level: requirePageAuth must 302 an anon GET /admin to /login
    // BEFORE any admin markup is ever written to the response body — proves a
    // flash is impossible (a client-side-only guard would instead 200 with
    // admin.html and redirect from JS, which the assertions below would catch).
    const resp = await context.request.get('/admin', { maxRedirects: 0 });
    expect(resp.status()).toBe(302);
    expect(resp.headers()['location']).toContain('/login');
    const body = await resp.text();
    // data-tab="users" is admin.html-only markup (server/views/admin.html) —
    // absent from login.html and every other view.
    expect(body).not.toContain('data-tab="users"');

    // Browser-level: the anon user actually lands on /login.
    const anon = await context.newPage();
    await anon.goto('/admin');
    await anon.waitForLoadState('networkidle');
    expect(anon.url()).toContain('/login');

    await context.close();
  });

  test('§sweep no console/page errors across editor surfaces', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console: ${m.text()}`);
    });
    await loginAs(page, 'admin');
    for (const route of ['/editor', '/localization', '/book-glossary', '/library', '/admin']) {
      await page.goto(route);
      await page.waitForLoadState('networkidle');
    }
    expect(errors).toEqual([]);
  });
});

/**
 * §4c — pipeline/apply controls are role-gated: `/editor`'s `#pipeline-panel`
 * and `#apply-panel` are shown only for head-editor/admin (client
 * `showPipelinePanel`/`showApplyPanel` in server/public/js/segment-editor.js,
 * gated on `getEffectiveRole()`; default `display:none` in the markup).
 *
 * IR-09 (Pass 1 design 2026-12-13, §2): on a book the server holds, the
 * panels it would refuse are not shown either. The unit's answer carries
 * `pipelineRefusedFor` (the roles the pipeline guard refuses) and `applyHeld`
 * (the faithful-write hold, which refuses admins too). The pipeline panel hides
 * for an effective role in `pipelineRefusedFor`; the apply panel hides when
 * `applyHeld` is set and the effective role is not admin. Admins see both, as
 * before. Chemistry holds both; the fixture book holds neither.
 *
 * This is read-only navigation — loading a module and reading panel
 * visibility depends on ROLE and BOOK, not module content, so it carries no
 * fixture-mutation collision with the writer specs that also touch m68664.
 *
 * Both directions are asserted: hidden for `editor` (least-privilege), and
 * both panels visible for `head-editor` on the fixture book (role-sensitivity
 * proof — so the chemistry arms' "hidden" isn't vacuously "always hidden").
 * §C307 A1 (item 5): the panels also need a reader who may write in the unit.
 * The fixture book is closed to everyone but admins, so the server's own answer
 * hides them from a head editor there; the proof answers for a book open to
 * head editors, which chemistry is not for these two panels (its holds).
 *
 * Since §C307 B1 the panels stand in the Umsjón menu, so each check opens it first: a closed menu would hide them
 * whatever the rule said. An editor is offered no such menu.
 */
test.describe('§4c pipeline/apply controls are role-gated', () => {
  const CHEM = { book: 'efnafraedi-2e', chapter: '1', module: 'm68664' };
  const FIXTURE = { book: '__e2e-fixture__', chapter: '1', module: 'm68664' };
  const pipelinePanel = (page) => page.locator('#pipeline-panel');
  const applyPanel = (page) => page.locator('#apply-panel');
  const firstRow = (page) => page.locator('.segment-row').first();

  /**
   * Open a unit by deep link. Panel visibility is decided synchronously inside
   * loadModule() right after renderModule(), so waiting for the rendered
   * segment list proves the module (and therefore the panel gating) has
   * finished loading.
   */
  async function openUnit(page, unit) {
    await page.goto(`/editor?book=${unit.book}&chapter=${unit.chapter}&module=${unit.module}`);
    await page.waitForLoadState('networkidle');
    await expect(firstRow(page)).toBeVisible({ timeout: 10000 });
  }

  test('§4c editor does not see pipeline/apply panels', async ({ page }) => {
    await loginAs(page, 'editor');
    await page.goto('/editor?book=efnafraedi-2e&chapter=1&module=m68664');
    await page.waitForLoadState('networkidle');
    // Panel visibility is decided synchronously inside loadModule() right
    // after renderModule(), so waiting for the rendered segment list proves
    // the module (and therefore the panel gating) has finished loading.
    await expect(page.locator('.segment-row').first()).toBeVisible({ timeout: 10000 });
    await expect(menuButton(page, 'filter')).toBeVisible(); // the control: the toolbar is drawn
    await expect(menuButton(page, 'manage')).toBeHidden();
    await expect(page.locator('#pipeline-panel')).toBeHidden();
    await expect(page.locator('#apply-panel')).toBeHidden();
  });

  test('§4c head-editor sees both where they may write and nothing is held (role-sensitivity proof)', async ({
    page,
  }) => {
    await loginAs(page, 'head-editor');
    await answerMayWrite(page, `/api/segment-editor/${FIXTURE.book}/1/${FIXTURE.module}`);
    await openUnit(page, FIXTURE);
    await openMenu(page, 'manage');
    await expect(pipelinePanel(page)).toBeVisible();
    await expect(applyPanel(page)).toBeVisible();
  });

  test('§4c A1: a head editor sees neither in a book closed to them, and an admin sees both', async ({
    page,
  }) => {
    await loginAs(page, 'head-editor');
    await openUnit(page, FIXTURE);
    await openMenu(page, 'manage'); // the menu itself stays: the chapter's repetitions are for reading
    await expect(pipelinePanel(page)).toBeHidden();
    await expect(applyPanel(page)).toBeHidden();
    await loginAs(page, 'admin');
    await openUnit(page, FIXTURE);
    await openMenu(page, 'manage');
    await expect(pipelinePanel(page)).toBeVisible();
    await expect(applyPanel(page)).toBeVisible();
  });

  test('§4c IR-09: head-editor on chemistry sees neither (the server refuses both)', async ({
    page,
  }) => {
    await loginAs(page, 'head-editor');
    await openUnit(page, CHEM);
    await openMenu(page, 'manage');
    await expect(pipelinePanel(page)).toBeHidden();
    await expect(applyPanel(page)).toBeHidden();
  });

  test('§4c IR-09: admin on chemistry sees both, as before', async ({ page }) => {
    await loginAs(page, 'admin');
    await openUnit(page, CHEM);
    await openMenu(page, 'manage');
    await expect(pipelinePanel(page)).toBeVisible();
    await expect(applyPanel(page)).toBeVisible();
  });

  test('§4c IR-09: an admin previewing head-editor sees neither on chemistry', async ({ page }) => {
    await loginAs(page, 'admin');
    await page.addInitScript(() => sessionStorage.setItem('rolePreviewOverride', 'head-editor'));
    await openUnit(page, CHEM);
    await openMenu(page, 'manage');
    await expect(pipelinePanel(page)).toBeHidden();
    await expect(applyPanel(page)).toBeHidden();
  });

  test('§4c IR-09: a role preview after Back throws nothing, and the unit opened again follows the role', async ({
    page,
  }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await loginAs(page, 'admin');
    await openUnit(page, CHEM);
    await openMenu(page, 'manage');
    await expect(pipelinePanel(page)).toBeVisible();
    await expect(applyPanel(page)).toBeVisible();

    // Back leaves the unit (moduleData is null, the unit's id is kept); the preview then re-runs both panels.
    await page.getByRole('button', { name: 'Til baka' }).click();
    await expect(page.locator('#editor-container')).toBeHidden();
    await page.locator('#role-preview-select').selectOption('head-editor');
    await expect
      .poll(() => page.evaluate(() => sessionStorage.getItem('rolePreviewOverride')))
      .toBe('head-editor');

    await page.locator(`.module-card[data-module-id="${CHEM.module}"]`).click();
    await expect(firstRow(page)).toBeVisible({ timeout: 10000 });
    await openMenu(page, 'manage');
    await expect(pipelinePanel(page)).toBeHidden();
    await expect(applyPanel(page)).toBeHidden();
    expect(errors).toEqual([]);
  });

  const unitApi = (unit) => `/api/segment-editor/${unit.book}/${unit.chapter}/${unit.module}`;

  test("§4c IR-09: on chemistry an admin's apply panel starts with the hold, before its status answers", async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    const { applyHeld } = await (await page.request.get(unitApi(CHEM))).json();
    expect(applyHeld).toMatch(/§C203/);
    let release = () => {};
    const released = new Promise((resolve) => (release = resolve));
    let asked = 0;
    await page.route(`**${unitApi(CHEM)}/apply-status`, async (route) => {
      asked += 1;
      await released;
      await route.continue();
    });
    // No networkidle here: the held status request keeps the network busy.
    await page.goto(`/editor?book=${CHEM.book}&chapter=${CHEM.chapter}&module=${CHEM.module}`);
    await expect(firstRow(page)).toBeVisible({ timeout: 10000 });
    await expect.poll(() => asked).toBeGreaterThan(0); // the status was asked for, and its answer is held back
    await expect(page.locator('#apply-status')).toHaveText(applyHeld);

    const answered = page.waitForResponse((r) => r.url().endsWith(`${unitApi(CHEM)}/apply-status`));
    release();
    await answered;
    await expect(page.locator('#apply-status')).toHaveText(applyHeld); // the server's answer says the same
  });

  // READ-ONLY: the save is stubbed. Its answer carries the saved row, so the page draws it in place and refreshes
  // its side panels a moment later (schedulePanelRefresh), as after a real save.
  test('§4c IR-09: after a save, the refresh asks nothing for the hidden apply panel', async ({
    page,
  }) => {
    await loginAs(page, 'head-editor');
    const { stats, otherPendingSegments } = await (await page.request.get(unitApi(CHEM))).json();
    await page.route(`**${unitApi(CHEM)}/edit`, (route) =>
      route.fulfill({
        json: {
          success: true,
          editId: 1,
          updated: false,
          unit: {
            book: CHEM.book,
            chapter: Number(CHEM.chapter),
            moduleId: CHEM.module,
            segmentIds: [route.request().postDataJSON().segmentId],
            edits: {},
            acceptances: {},
            suggestions: {},
            stats,
            otherPendingSegments,
          },
          termWarnings: [],
          qaFindings: [],
        },
      })
    );
    const unitLoads = [];
    const statusAsks = [];
    page.on('request', (r) => {
      if (r.url().endsWith(unitApi(CHEM))) unitLoads.push(r.url());
      if (r.url().endsWith(`${unitApi(CHEM)}/apply-status`)) statusAsks.push(r.url());
    });
    await openUnit(page, CHEM);
    await openMenu(page, 'manage');
    await expect(applyPanel(page)).toBeHidden();
    await closeMenu(page, 'manage');

    const row = page
      .locator('#segments-body tr')
      .filter({ has: page.locator('.btn-edit') }) // by class: a hidden button has no role to find (§C307 B3)
      .first();
    await pressInRow(row.locator('.btn-edit'));
    const box = row.locator('textarea');
    await box.fill(`${await box.inputValue()} zz`);
    const refreshed = page.waitForResponse((r) => r.url().endsWith(`${unitApi(CHEM)}/terms`));
    await row.getByRole('button', { name: 'Vista', exact: true }).click();

    await refreshed; // control: the side panels refreshed, and not as part of loading the unit again
    expect(unitLoads).toHaveLength(1);
    expect(statusAsks).toEqual([]);
  });
});
