// @ts-check
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { rewriteUnitAnswer } = require('./helpers/unit-answer');
const { openMenu } = require('./helpers/toolbar');

/**
 * §C307 A1: a reader who may not write in a chapter can read it. A banner says so, the page offers no edit action by
 * button or by key, and it sends none of the unit's eight writes. The server's own check is unchanged.
 *
 * WHAT DECIDES IT is the unit's answer (`mayWrite`), never the role the page shows (the role preview included).
 * - The first test opens a chemistry unit as an editor the server refuses: no users row, and chemistry is a study book,
 *   so it is always assignment-enforced. That runs the whole chain, with no stub. The serve records no opening (an
 *   opening needs an assigned editor), so no other spec's unit changes.
 * - The rest open the fixture unit as an admin and rewrite the answer's mayWrite to false or true. An admin may write,
 *   so "nothing was sent" measures the page alone. Each has a control with mayWrite true, driven the same way, that
 *   does send.
 *
 * READ-ONLY: every write the controls send is answered here, never by the server.
 */
const FIXTURE = { book: '__e2e-fixture__', chapter: '1', module: 'm68664' };
const CHEM = { book: 'efnafraedi-2e', chapter: '1', module: 'm68664' };
const APPENDIX = { book: 'efnafraedi-2e', chapter: '-1', module: 'm68859' };
const BANNER = 'Þú getur lesið þennan kafla en ekki breytt honum.';
const APPENDIX_BANNER = 'Þú getur lesið þennan hluta en ekki breytt honum.';
/** One block of one of the fixture unit's figure cards (drafts-per-person.spec.js types into the same one). */
const FIGURE = 'CNX_Chem_01_01_WaterDom';
const FIGURE_BLOCK = 'Quantity';
const REFUSED_EDITOR = { id: 88730, username: 'e2e-a1-refused' }; // no users row
const ADMIN = { id: 88731, username: 'e2e-a1-admin' };

const apiOf = (u) => `/api/segment-editor/${u.book}/${u.chapter}/${u.module}`;
/** The eight writes requireBookAccess guards, as the page addresses them. */
const WRITES = [
  /\/fable-comparison-opened$/,
  /\/edit$/,
  /\/suggestions\/reject$/,
  /\/figures\/[^/]+\/block$/,
  /\/figures\/[^/]+\/state$/,
  /\/accept$/,
  /\/done$/,
  /\/propagate$/,
];
const isWrite = (unit, url, method) =>
  method === 'POST' &&
  new URL(url).pathname.startsWith(apiOf(unit) + '/') &&
  WRITES.some((re) => re.test(new URL(url).pathname));

/**
 * Every write the page sends for the unit, answered here (409), so none reaches the server. Register before opening.
 * @returns {string[]} the paths, as they are sent
 */
async function answerWrites(page, unit) {
  const sent = [];
  await page.route(
    (url) => url.pathname.startsWith(apiOf(unit) + '/'),
    (route) => {
      const r = route.request();
      if (!isWrite(unit, r.url(), r.method())) return route.continue();
      sent.push(new URL(r.url()).pathname);
      return route.fulfill({ status: 409, json: { error: 'E2E_STUB', message: 'stubbed' } });
    }
  );
  return sent;
}

/**
 * Rewrite the unit's answer: its mayWrite, and `more` for anything else a test plants. Register before opening.
 * @returns {Promise<() => Promise<void>>} removes the rewrite
 */
const rewriteUnit = (page, unit, mayWrite, more = () => {}) =>
  rewriteUnitAnswer(page, apiOf(unit), (json) => {
    json.mayWrite = mayWrite;
    more(json);
  });

const firstRow = (page) => page.locator('#segments-body tr[data-segment-id]').first();

async function openUnit(page, unit) {
  await page.goto(`/editor?book=${unit.book}&chapter=${unit.chapter}&module=${unit.module}`);
  await expect(firstRow(page)).toBeVisible({ timeout: 15000 });
}

/** The first row with Icelandic text and an acceptance button (in a writable unit). */
const acceptableRow = (page) =>
  page
    .locator('#segments-body tr[data-segment-id]')
    .filter({ has: page.locator('.btn-edit') })
    .filter({ has: page.locator('.btn-accept[data-mode="single"]') })
    .first();

/** Let a key's handlers and any request they start run; nothing else marks that nothing happened. */
const settle = (page) => page.evaluate(() => new Promise((r) => setTimeout(r, 400)));

test.describe('§C307 A1: the whole chain, with no stub', () => {
  test('an editor chemistry refuses reads the unit: the banner, and no edit action', async ({
    page,
  }) => {
    await loginAs(page, 'editor', REFUSED_EDITOR.id, { username: REFUSED_EDITOR.username });
    const served = page.waitForResponse(
      (r) => r.request().method() === 'GET' && new URL(r.url()).pathname === apiOf(CHEM)
    );
    await openUnit(page, CHEM);
    expect((await (await served).json()).mayWrite).toBe(false);
    await expect(page.locator('#read-only-banner')).toBeVisible();
    await expect(page.locator('#read-only-banner')).toHaveText(BANNER);
    await expect(page.locator('#segments-body .btn-edit')).toHaveCount(0);
    await expect(page.locator('#segments-body .btn-accept')).toHaveCount(0);
    await expect(page.locator('#btn-done')).toBeHidden();
  });

  test('an appendix is no chapter: its banner says "hluta", and the next chapter’s says "kafla"', async ({
    page,
  }) => {
    await loginAs(page, 'editor', REFUSED_EDITOR.id, { username: REFUSED_EDITOR.username });
    await openUnit(page, APPENDIX);
    await expect(page.locator('#read-only-banner')).toHaveText(APPENDIX_BANNER);
    await page.locator('#btn-back').click();
    await page.locator('#chapter-select').selectOption(CHEM.chapter);
    await page.locator(`.module-card[data-module-id="${CHEM.module}"]`).click();
    await expect(page.locator('#read-only-banner')).toHaveText(BANNER);
    await expect(page.locator('#read-only-banner')).toBeVisible();
  });

  test('control: an admin on the same unit gets no banner, and the edit actions', async ({
    page,
  }) => {
    await loginAs(page, 'admin', ADMIN.id, { username: ADMIN.username });
    await openUnit(page, CHEM);
    await page.locator('#segments-body tr:has(.btn-edit)').first().hover(); // they show on the row pointed at (§C307 B3)
    await expect(page.locator('#segments-body .btn-edit').first()).toBeVisible();
    await expect(page.locator('#read-only-banner')).toBeHidden();
    await expect(page.locator('#btn-done')).toBeVisible();
  });
});

test.describe('§C307 A1: the page follows mayWrite (an admin, the answer rewritten)', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, 'admin', ADMIN.id, { username: ADMIN.username });
  });

  test('read-only: the banner is drawn with the rows, and the row has no Breyta, no ✓ and no "Merkja sem lokið"', async ({
    page,
  }) => {
    await rewriteUnit(page, FIXTURE, false);
    await page.goto(
      `/editor?book=${FIXTURE.book}&chapter=${FIXTURE.chapter}&module=${FIXTURE.module}`
    );
    // At the first frame that has a row, the banner is already up: the rows do not move down under it later.
    const atFirstRow = await page.waitForFunction(() => {
      if (!document.querySelector('#segments-body tr[data-segment-id]')) return null;
      const banner = document.getElementById('read-only-banner');
      return { banner: !!banner && banner.getClientRects().length > 0 };
    });
    expect(await atFirstRow.jsonValue()).toEqual({ banner: true });
    await expect(page.locator('#read-only-banner')).toHaveText(BANNER);
    await expect(page.locator('#segments-body .btn-edit')).toHaveCount(0);
    await expect(page.locator('#segments-body .btn-accept')).toHaveCount(0);
    await expect(page.locator('#btn-done')).toBeHidden();
  });

  // Outside a box, the first Ctrl+Shift+Enter puts the cursor on the first row that can be confirmed and the second
  // confirms it (the keyboard stream), so the key is pressed twice; the control below shows two presses send one.
  test('read-only: Enter, Ctrl+Enter and Ctrl+Shift+Enter open nothing and send nothing', async ({
    page,
  }) => {
    const sent = await answerWrites(page, FIXTURE);
    await rewriteUnit(page, FIXTURE, false);
    await openUnit(page, FIXTURE);
    await firstRow(page).locator('td.col-is .segment-content').focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Control+Shift+Enter');
    await page.keyboard.press('Control+Shift+Enter');
    await page.keyboard.press('Control+Enter');
    await settle(page);
    await expect(page.locator('.edit-panel.active')).toHaveCount(0);
    expect(sent).toEqual([]);
  });

  test('control: the same keys open the row and send one acceptance', async ({ page }) => {
    const sent = await answerWrites(page, FIXTURE);
    await rewriteUnit(page, FIXTURE, true);
    await openUnit(page, FIXTURE);
    const row = acceptableRow(page);
    await row.locator('td.col-is .segment-content').focus();
    await page.keyboard.press('Enter');
    await expect(row.locator('.edit-panel.active')).toHaveCount(1);
    await page.keyboard.press('Control+Shift+Enter');
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toMatch(/\/accept$/);
  });

  test('control: outside a box, two presses of Ctrl+Shift+Enter send one acceptance', async ({
    page,
  }) => {
    const sent = await answerWrites(page, FIXTURE);
    await rewriteUnit(page, FIXTURE, true);
    await openUnit(page, FIXTURE);
    await page.keyboard.press('Control+Shift+Enter');
    await page.keyboard.press('Control+Shift+Enter');
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toMatch(/\/accept$/);
  });

  test('read-only: a kept draft is not put in a pane, and stays where it was stored', async ({
    page,
  }) => {
    const sent = await answerWrites(page, FIXTURE);
    const stopRewrite = await rewriteUnit(page, FIXTURE, false);
    await openUnit(page, FIXTURE);
    const segId = await firstRow(page).getAttribute('data-segment-id');
    const text = 'e2e-a1 geymdur texti';
    const key = await page.evaluate(
      ({ unit, segId, text }) => {
        const k =
          userStorage.scope('seg-draft:') +
          `${unit.book}/${unit.chapter}/${unit.module}:e2e-a1-tab`;
        // A kept text: the text of a save the server refused, under the refusal's code (here the one a save gets
        // without the chapter's assignment). It comes back in its pane unasked (segment-save-state.js draftEntry).
        const value = segmentSaveState.buildDraftValue(
          { [segId]: { text, refused: 'Chapter access denied' } },
          Date.now()
        );
        localStorage.setItem(k, JSON.stringify(value));
        return k;
      },
      { unit: FIXTURE, segId, text }
    );
    await page.reload();
    await expect(firstRow(page)).toBeVisible({ timeout: 15000 });
    await settle(page);
    await expect(page.locator('.edit-panel.active')).toHaveCount(0);
    expect(await page.evaluate((k) => localStorage.getItem(k), key)).toContain(text);
    expect(sent).toEqual([]);

    // Control: the same draft, in a unit the reader may write, comes back in its pane unasked (a kept text).
    await stopRewrite();
    await page.reload();
    await expect(
      page.locator(`#segments-body tr[data-segment-id="${segId}"] .edit-panel.active textarea`)
    ).toHaveValue(text, { timeout: 15000 });
  });

  // A figure draft, like a segment draft, stays stored where the reader may not write. Restored, it would be put in
  // cards that are for reading, and then cleared (figRestoreDraft). The control shows the same draft is restored.
  for (const [what, mayWrite] of [
    [
      'read-only: a stored figure draft is not put in the cards, and stays where it was stored',
      false,
    ],
    ['control: with mayWrite, the stored figure draft is put in its block', true],
  ]) {
    test(what, async ({ page }) => {
      await rewriteUnit(page, FIXTURE, mayWrite);
      await openUnit(page, FIXTURE);
      const text = 'e2e-a1 myndadrög';
      const key = await page.evaluate(
        ({ unit, text, figure, block }) => {
          const k = figureDrafts.figDraftKey(
            userStorage.userId(),
            unit.book,
            unit.chapter,
            unit.module,
            'e2e-a1-tab'
          );
          const figures = { [figure]: { blocks: { [block]: text } } };
          localStorage.setItem(k, JSON.stringify({ ts: Date.now(), figures }));
          return k;
        },
        { unit: FIXTURE, text, figure: FIGURE, block: FIGURE_BLOCK }
      );
      const figures = page.waitForResponse((r) => r.url().endsWith(`${apiOf(FIXTURE)}/figures`));
      await page.reload();
      await figures;
      await settle(page);
      const values = await page
        .locator('[data-figure-card] [data-block-input]')
        .evaluateAll((els) => els.map((e) => e.value));
      if (mayWrite) {
        await expect(
          page.locator(
            `[data-figure-card="${FIGURE}"] [data-block-input][data-block-key="${FIGURE_BLOCK}"]`
          )
        ).toHaveValue(text);
      } else {
        expect(values).not.toContain(text);
        expect(await page.evaluate((k) => localStorage.getItem(k), key)).toContain(text);
      }
    });
  }

  // Every caller of openEditPanel is gated before it, so no button or key reaches it here; its own check is the one
  // that holds if a caller is added without one. The page exposes it (window.openEditPanel), so it is asked directly.
  for (const [what, mayWrite, panes] of [
    ['read-only: openEditPanel itself opens no pane', false, 0],
    ['control: with mayWrite, openEditPanel opens the pane', true, 1],
  ]) {
    test(what, async ({ page }) => {
      await rewriteUnit(page, FIXTURE, mayWrite);
      await openUnit(page, FIXTURE);
      const segId = await acceptableRow(page)
        .or(firstRow(page))
        .first()
        .getAttribute('data-segment-id');
      await page.evaluate((id) => window.openEditPanel(id), segId);
      await settle(page);
      await expect(page.locator('.edit-panel.active')).toHaveCount(panes);
    });
  }

  /** A segment edit row as the unit's answer carries one (unitView.test.js's golden), by another editor unless `over` says. */
  const plantedEdit = (seg, over) => ({
    id: 0,
    book: FIXTURE.book,
    chapter: Number(FIXTURE.chapter),
    module_id: FIXTURE.module,
    segment_id: seg.segmentId,
    original_content: seg.is,
    edited_content: `${seg.is} (e2e-a1)`,
    category: null,
    editor_note: null,
    status: 'pending',
    editor_id: 'e2e-a1-other',
    editor_username: 'e2e-a1-other',
    reviewer_id: null,
    reviewer_username: null,
    reviewer_note: null,
    created_at: '2026-12-01 10:00:00',
    reviewed_at: null,
    applied_at: null,
    review_id: null,
    served_version_id: null,
    occurrence: null,
    origin: null,
    displayed_edit_id: null,
    displayed_edit_sha256: null,
    accepted_suggestions: null,
    contentSha256: null,
    approvable: false,
    ...over,
  });
  /** An acceptance row as the unit's answer carries one, by another editor unless `over` says. */
  const plantedAcceptance = (seg, over) => ({
    id: 0,
    book: FIXTURE.book,
    chapter: Number(FIXTURE.chapter),
    module_id: FIXTURE.module,
    segment_id: seg.segmentId,
    accepted_by: 'e2e-a1-other',
    accepted_by_username: 'e2e-a1-other',
    accepted_content: seg.is,
    accepted_at: '2026-12-01 10:00:00',
    applied_at: null,
    occurrence: null,
    served_version_id: null,
    status: 'active',
    ...over,
  });
  /**
   * History a reader meets on rows, planted into the answer (nothing is written): another editor's pending, approved
   * and returned edits, another's acceptance, the reader's own acceptance, and an edit in discussion.
   */
  const plantHistory = (json) => {
    const [pending, approved, rejected, otherAcc, ownAcc, discuss] = json.segments.filter(
      (s) => s.hasTranslation
    );
    const returned = { reviewer_id: 'e2e-a1-head', reviewer_username: 'e2e-a1-head' };
    json.edits[pending.segmentId] = [plantedEdit(pending, { id: 990001, approvable: true })];
    json.edits[approved.segmentId] = [
      plantedEdit(approved, { id: 990002, status: 'approved', ...returned }),
    ];
    json.edits[rejected.segmentId] = [
      plantedEdit(rejected, { id: 990003, status: 'rejected', reviewer_note: 'Nei.', ...returned }),
    ];
    json.edits[discuss.segmentId] = [
      plantedEdit(discuss, {
        id: 990004,
        status: 'discuss',
        reviewer_note: 'Hvers vegna?',
        ...returned,
      }),
    ];
    json.acceptances[otherAcc.segmentId] = plantedAcceptance(otherAcc, { id: 990101 });
    json.acceptances[ownAcc.segmentId] = plantedAcceptance(ownAcc, {
      id: 990102,
      accepted_by: String(ADMIN.id),
      accepted_by_username: ADMIN.username,
    });
    return { pending, approved, rejected, otherAcc, ownAcc, discuss };
  };

  // The head editor's actions on rows (✓, ✗, Ræða, Opna aftur, Afturkalla) and revoking another's acceptance are
  // refused by the server to anyone whose answer says mayWrite false, so they go. Revoking one's own acceptance and
  // answering a discussion are not refused (no chapter check; §C210 lets anyone on the page answer), so they stay, and
  // are listed for [USER] (§C307 A1).
  for (const [what, mayWrite] of [
    [
      'read-only: rows with history offer no review action and no revoke of another reader’s acceptance',
      false,
    ],
    ['control: with mayWrite, the same rows offer them', true],
  ]) {
    test(what, async ({ page }) => {
      let rows = null;
      await rewriteUnit(page, FIXTURE, mayWrite, (json) => {
        rows = plantHistory(json);
      });
      await openUnit(page, FIXTURE);
      const row = (s) => page.locator(`#segments-body tr[data-segment-id="${s.segmentId}"]`);
      const n = mayWrite ? 1 : 0;
      await expect(row(rows.pending).locator('.btn-approve')).toHaveCount(n);
      await expect(row(rows.pending).locator('.btn-reject')).toHaveCount(n);
      await expect(row(rows.pending).locator('.btn-discuss')).toHaveCount(n);
      await expect(row(rows.approved).locator('[data-action="unapproveEdit"]')).toHaveCount(n);
      await expect(row(rows.rejected).locator('[data-action="reopenEdit"]')).toHaveCount(n);
      await expect(row(rows.otherAcc).locator('[data-action="revokeAcceptance"]')).toHaveCount(n);
      if (mayWrite) await expect(page.locator('#review-bar')).toBeVisible();
      else await expect(page.locator('#review-bar')).toBeHidden();
      // Allowed by the server either way: they stay.
      await expect(row(rows.ownAcc).locator('[data-action="revokeAcceptance"]')).toHaveCount(1);
      await expect(row(rows.discuss).locator('[data-action="openDiscussion"]')).toHaveCount(1);
    });
  }

  // §C307 A1, item 5 ([USER] 2026-12-25): writing the approved text, publishing it and restoring a version are refused
  // to every reader whose answer says mayWrite false, so their panels are not offered. The version history opens from
  // the apply panel and goes with it. What the menu holds for reading stays.
  for (const [what, mayWrite] of [
    ['read-only: Umsjón offers no panel that writes, and still the chapter’s repetitions', false],
    ['control: with mayWrite, Umsjón offers them all', true],
  ]) {
    test(what, async ({ page }) => {
      await rewriteUnit(page, FIXTURE, mayWrite);
      const asked = [];
      page.on('request', (r) => {
        if (r.url().endsWith(`${apiOf(FIXTURE)}/apply-status`)) asked.push(r.url());
      });
      await openUnit(page, FIXTURE);
      const menu = await openMenu(page, 'manage');
      const check = async () => {
        await expect(menu.locator('#btn-repetition-report')).toBeVisible();
        for (const id of ['#pipeline-panel', '#apply-panel', '#btn-history']) {
          await expect(menu.locator(id)).toBeVisible({ visible: mayWrite });
        }
      };
      await check();
      // The page draws its panels again when the shown role changes (layout.js): no panel comes back then either.
      await page.locator('#role-preview-select').selectOption('head-editor');
      await check();
      await page.locator('#role-preview-select').selectOption('');
      await check();
      expect(asked.length > 0).toBe(mayWrite);
    });
  }

  test('read-only: the figure cards are for reading', async ({ page }) => {
    await rewriteUnit(page, FIXTURE, false);
    const figures = page.waitForResponse((r) => r.url().endsWith(`${apiOf(FIXTURE)}/figures`));
    await openUnit(page, FIXTURE);
    await figures;
    await expect(page.locator('#figure-review-section > summary')).toHaveText(/^Þýddar myndir/);
  });

  test('control: with mayWrite, the figure cards are for review', async ({ page }) => {
    await rewriteUnit(page, FIXTURE, true);
    const figures = page.waitForResponse((r) => r.url().endsWith(`${apiOf(FIXTURE)}/figures`));
    await openUnit(page, FIXTURE);
    await figures;
    await expect(page.locator('#figure-review-section > summary')).toHaveText(
      /^Myndatexti til yfirlestrar/
    );
  });

  for (const [what, mayWrite, posts] of [
    ['read-only: the Fable comparison opens and sends nothing', false, 0],
    ['control: with mayWrite, opening it sends its one event', true, 1],
  ]) {
    test(what, async ({ page }) => {
      const sent = await answerWrites(page, FIXTURE);
      let flagged = null;
      await rewriteUnit(page, FIXTURE, mayWrite, (json) => {
        const seg = json.segments.find((s) => s.hasTranslation);
        seg.fableMeaning = { before: 'Eldri texti.' };
        flagged = seg.segmentId;
      });
      await openUnit(page, FIXTURE);
      const row = page.locator(`#segments-body tr[data-segment-id="${flagged}"]`);
      await row.locator('.fable-flag-btn').click();
      await expect(row.locator('[data-fable-comparison]')).toBeVisible();
      await settle(page);
      expect(sent.filter((p) => p.endsWith('/fable-comparison-opened'))).toHaveLength(posts);
    });
  }

  for (const [what, mayWrite, buttons] of [
    ['read-only: a repetition is shown without its "Nota þessa þýðingu"', false, 0],
    ['control: with mayWrite, the repetition has its button', true, 1],
  ]) {
    test(what, async ({ page }) => {
      let hinted = null;
      await rewriteUnit(page, FIXTURE, mayWrite, (json) => {
        hinted = json.segments.find((s) => s.hasTranslation).segmentId;
      });
      await page.route(`**${apiOf(FIXTURE)}/repetitions`, (route) =>
        route.fulfill({
          json: {
            repetitions: [
              {
                segmentId: hinted,
                suggestion: { is_text: 'Endurtekin þýðing.', chapter: 2, module_id: 'm00001' },
              },
            ],
          },
        })
      );
      await openUnit(page, FIXTURE);
      const row = page.locator(`#segments-body tr[data-segment-id="${hinted}"]`);
      await expect(row.locator('.repetition-hint')).toBeVisible();
      await expect(row.locator('[data-action="insertRepetition"]')).toHaveCount(buttons);
    });
  }
});
