/**
 * Heim, the front page (interface audit 2026-11-13, IA-4; register §C221):
 *
 *   HM-01  an editor sees the chapters assigned to them, and nobody with nothing assigned is told
 *          "Þú hefur lokið öllum verkefnum";
 *   SH-12  a guest is told they are a guest;
 *   HM-03  a reviewer's question and a rejection read differently, and name the text concerned;
 *   HM-04  the link opens the row, not only the module.
 *
 * The editor with a chapter is seeded by seed-fixture.js (provider id 90301, efnafraedi-2e chapter 5).
 */
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');

const card = (page) => page.locator('#current-task-card');

async function openHeim(page, role, userId) {
  await loginAs(page, role, userId);
  const answered = page.waitForResponse((r) => r.url().endsWith('/api/my-work/today'));
  await page.goto('/');
  expect((await answered).status()).toBe(200);
}

test.describe('Heim says what applies to the reader (HM-01, SH-12)', () => {
  test('a guest is told they are a guest, not congratulated', async ({ page }) => {
    await openHeim(page, 'viewer');
    await expect(card(page)).toContainText('Þú ert gestur');
    await expect(page.locator('body')).not.toContainText('lokið öllum verkefnum');
    await expect(page.locator('#greeting-subtitle')).not.toContainText('vel gert');
  });

  test('an editor with no chapter is told so and offered the editor', async ({ page }) => {
    await openHeim(page, 'editor');
    await expect(card(page)).toContainText('Engum kafla úthlutað enn');
    await expect(card(page).getByRole('link', { name: 'Opna ritil' })).toHaveAttribute(
      'href',
      '/editor'
    );
    await expect(page.locator('#my-chapters-section')).toBeHidden();
    await expect(page.locator('body')).not.toContainText('lokið öllum verkefnum');
  });

  test('an editor with a chapter sees it, with a link into the editor', async ({ page }) => {
    await openHeim(page, 'editor', 90301);
    const chapters = page.locator('#my-chapters-section');
    await expect(chapters).toBeVisible();
    await expect(chapters).toContainText('Kaflarnir þínir');
    const link = chapters.locator('a.up-next-item');
    await expect(link).toHaveCount(1);
    await expect(link).toContainText('Kafli 5');
    await expect(link).toHaveAttribute('href', '/editor?book=efnafraedi-2e&chapter=5');
    await expect(card(page)).toContainText('Ekkert bíður svars frá þér');
  });

  test('control: a head editor with nothing waiting is still congratulated', async ({ page }) => {
    await loginAs(page, 'head-editor');
    await page.route('**/api/my-work/today', async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({
        response,
        json: { ...body, adminStats: { globalPendingCount: 0, readyToApplyCount: 0 } },
      });
    });
    await page.goto('/');
    await expect(card(page)).toContainText('Ekkert verkefni í dag!');
  });
});

test.describe("a reviewer's answer (HM-03) and its link (HM-04)", () => {
  test('a question and a rejection read differently and name the text', async ({ page }) => {
    await loginAs(page, 'editor');
    const task = (kind, id) => ({
      id,
      type: 'changes_requested',
      kind,
      book: '__e2e-fixture__',
      bookLabel: 'E2E Fixture',
      chapter: 1,
      section: 'm68664',
      reviewedBy: 'Yfirlesari',
      notes: kind === 'question' ? 'Nútíð eða þátíð?' : 'Rangt hugtak',
      excerpt: kind === 'question' ? 'Efnið er vatn' : 'Hafnaður texti',
      editorUrl: `/segment-editor?book=__e2e-fixture__&chapter=1&module=m68664&segment=s-${id}`,
      priority: 1,
    });
    await page.route('**/api/my-work/today', async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      const question = task('question', 1);
      const rejected = task('rejected', 2);
      await route.fulfill({
        response,
        json: {
          ...body,
          currentTask: question,
          upNext: [rejected],
          allTasks: [question, rejected],
          needsAttention: [question, rejected],
          quickStats: { ...body.quickStats, totalTasks: 2, changesRequested: 2 },
        },
      });
    });
    await page.goto('/');

    await expect(card(page)).toContainText('Spurning frá yfirlesara');
    await expect(card(page)).toContainText('Spurning frá Yfirlesari');
    await expect(card(page)).toContainText('Efnið er vatn');
    await expect(card(page)).toContainText('Nútíð eða þátíð?');
    const answer = card(page).getByRole('link', { name: 'Svara' });
    await expect(answer).toHaveAttribute('href', /segment=s-1$/);

    const next = page.locator('#up-next-list a.up-next-item');
    await expect(next).toHaveCount(1);
    await expect(next).toContainText('Hafnað');
    await expect(next).toHaveAttribute('href', /segment=s-2$/);
  });

  test('a link that names a segment opens the editor on that row', async ({ page }) => {
    await loginAs(page, 'editor');
    const res = await page.request.get('/api/segment-editor/__e2e-fixture__/1/m68664');
    expect(res.ok()).toBe(true);
    const { segments } = await res.json();
    // A row well inside the module, so it is not on screen when the module first draws.
    const target = segments[Math.floor(segments.length * 0.6)].segmentId;

    await page.goto(
      '/editor?book=__e2e-fixture__&chapter=1&module=m68664&segment=' + encodeURIComponent(target)
    );
    const cursor = page.locator('.segment-row.kbd-cursor');
    await expect(cursor).toHaveCount(1);
    await expect(cursor).toHaveAttribute('data-segment-id', target);
  });
});

// HM-02's label (register §C221, §C222): an edit is reviewable once saved, and nothing is "sent" any more, so the
// detailed view's waiting edits say "Vistað <date>", not "Sent <date>". The row's grouping is HM-02's other half.
test.describe('Heim: a saved edit reads Vistað (HM-02)', () => {
  test('the detailed view says Vistað, not Sent', async ({ page }) => {
    await loginAs(page, 'editor');
    await page.route('**/api/my-work', async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      const row = {
        bookLabel: 'E2E Fixture',
        book: '__e2e-fixture__',
        chapter: 1,
        section: 'm68664',
        submittedAt: '2026-11-17 10:00:00',
        daysPending: 0,
      };
      await route.fulfill({
        response,
        json: {
          ...body,
          pendingSubmissions: [row],
          summary: { ...body.summary, pendingSubmissionsCount: 1 },
        },
      });
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'Nákvæmt yfirlit' }).click();
    const list = page.locator('#submissions-list');
    await expect(list).toContainText('m68664');
    await expect(list).toContainText('Vistað ');
    await expect(list).not.toContainText('Sent ');
  });
});

/**
 * IR-21 and IR-19 (design three, 2026-12-13, approved 2026-12-19). "Engin verkefni í dag – vel gert!" stood
 * above a card saying edits wait for a decision, and a reviewer whose numbers could not be read was congratulated
 * too. The subtitle and the card now take one answer, which never celebrates while anything waits. Answers to the
 * reader's questions are listed under "Svör við spurningum þínum". Each test stubs /today from the real answer.
 */
test.describe('Heim never celebrates while something waits (IR-21), and lists answers (IR-19)', () => {
  const stubToday = (page, change) =>
    page.route('**/api/my-work/today', async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({
        response,
        json: change({
          ...body,
          currentTask: null,
          upNext: [],
          allTasks: [],
          needsAttention: [],
          quickStats: { ...body.quickStats, totalTasks: 0, changesRequested: 0 },
        }),
      });
    });
  const subtitle = (page) => page.locator('#greeting-subtitle');
  const ANSWER = {
    id: 1,
    book: 'efnafraedi-2e',
    bookLabel: 'Efnafræði',
    chapter: 5,
    section: 'm68724',
    excerpt: 'Þetta á að vera í nútíð',
    answeredBy: 'hofundur@skoli.example',
    answeredAt: '2026-12-19 10:00:00',
    editorUrl:
      '/segment-editor?book=efnafraedi-2e&chapter=5&module=m68724&segment=m68724%3Apara%3Afs-1',
  };

  test('a head editor with edits waiting for a decision is not congratulated above the card', async ({
    page,
  }) => {
    await loginAs(page, 'head-editor');
    await stubToday(page, (b) => ({
      ...b,
      answers: [],
      adminStats: { globalPendingCount: 3, readyToApplyCount: 0 },
    }));
    await page.goto('/');
    await expect(card(page)).toContainText('3 breytingar bíða úrskurðar þíns.');
    await expect(subtitle(page)).not.toContainText('vel gert');
  });

  test('a head editor whose numbers could not be read is not congratulated', async ({ page }) => {
    await loginAs(page, 'head-editor');
    await stubToday(page, (b) => ({ ...b, answers: [], adminStats: null }));
    await page.goto('/');
    await expect(card(page)).toContainText('Engin ritstjórnarverkefni í dag');
    await expect(card(page).getByRole('link', { name: 'Skoða úrlausnir' })).toHaveAttribute(
      'href',
      '/editor?view=reviews'
    );
    await expect(card(page)).not.toContainText('Ekkert verkefni í dag!');
    await expect(subtitle(page)).not.toContainText('vel gert');
  });

  test('answers to your questions are listed, each opening its row, and nothing is celebrated', async ({
    page,
  }) => {
    await loginAs(page, 'head-editor');
    await stubToday(page, (b) => ({
      ...b,
      answers: [ANSWER],
      adminStats: { globalPendingCount: 0, readyToApplyCount: 0 },
    }));
    await page.goto('/');
    const answers = page.locator('#answers-section');
    await expect(answers).toBeVisible();
    await expect(answers).toContainText('Svör við spurningum þínum');
    const link = answers.locator('a.up-next-item');
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute('href', ANSWER.editorUrl);
    await expect(link).toContainText('hofundur@skoli.example');
    await expect(link).toContainText('Þetta á að vera í nútíð');
    await expect(card(page)).toContainText('Engin ritstjórnarverkefni í dag');
    await expect(card(page)).not.toContainText('Ekkert verkefni í dag!');
    await expect(subtitle(page)).not.toContainText('vel gert');
  });

  test('control: with nothing waiting and no answer field at all, the page still congratulates', async ({
    page,
  }) => {
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await loginAs(page, 'head-editor');
    await stubToday(page, (b) => {
      const { answers, ...rest } = b; // the field as an older server sends it: absent
      void answers;
      return { ...rest, adminStats: { globalPendingCount: 0, readyToApplyCount: 0 } };
    });
    await page.goto('/');
    await expect(card(page)).toContainText('Ekkert verkefni í dag!');
    await expect(subtitle(page)).toContainText('vel gert');
    await expect(page.locator('#answers-section')).toBeHidden();
    // Heim's loader catches its own errors: a throw shows "Villa við að hlaða gögnum" and stops the numbers,
    // which are drawn after the answers. A page error alone would not see it.
    await expect(page.locator('#greeting')).not.toContainText('Villa');
    await expect(page.locator('#stat-completed')).toHaveText('0');
    expect(errors).toEqual([]);
  });
});
