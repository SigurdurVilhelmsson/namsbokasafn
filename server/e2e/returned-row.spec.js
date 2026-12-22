// @ts-check
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');

/**
 * IR-11 (design two, row 4: docs/superpowers/specs/2026-12-13-pass1-messages-undo-returned-rows-design.md, approved by
 * [USER] on 2026-12-18 with questions 3, 4 and 5): a returned row says why. On the reader's own row whose newest edit
 * was rejected or questioned, under the text stand who returned it, the reason, and the words the reader had proposed,
 * marked against the served text. A button puts those words back in the box, as the repetition hint's button puts its
 * suggestion, and the save lists a returned-restore item with that text. "Opna aftur" is gone from that row.
 *
 * READ-ONLY. Nothing is written to the server: the unit GET is rewritten on this page alone, so every row is virgin
 * except the planted ones, and any write the page sends is recorded and refused (500). The save test reads the refused
 * request's body. The real write and read behind a returned row (rejectEdit, then the unit's rows for its author) are
 * server/__tests__/returnedRowData.test.js's. User id 88670 is this spec's alone.
 */
const UI = new Function(
  `${fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'ui-strings.js'), 'utf8')}; return UI;`
)();

const BOOK = '__e2e-fixture__';
const CHAPTER = '1';
const MODULE = 'm68664';
const MODULE_URL = `/api/segment-editor/${BOOK}/${CHAPTER}/${MODULE}`;
const USER_ID = 88670;
const USERNAME = 'e2e-returned-row';
const REVIEWER = 'e2e-yfirlesari';
const REASON = 'Rangt hugtak hér.';
const QUESTION = 'Hvers vegna þetta orð?';
const PROPOSED = ' (tillaga mín)';
const MARKUP_REASON = '<img src="x" onerror="window.__returnedXss = 1">Sjá <b>hér</b>';

const rowOf = (page, segmentId) =>
  page.locator(`#segments-body tr[data-segment-id="${segmentId}"]`);
const blockOf = (page, segmentId) => rowOf(page, segmentId).locator('.returned-block');

/** A planted edit on `seg`, in the shape the unit GET serves (enter-opens-row.spec.js's, with a reviewer). */
const planted = (
  seg,
  id,
  status,
  { editor = USERNAME, note = REASON, proposed = `${seg.is}${PROPOSED}` } = {}
) => ({
  id,
  segment_id: seg.segmentId,
  status,
  editor_username: editor,
  reviewer_username: REVIEWER,
  reviewer_note: note,
  category: null,
  editor_note: null,
  original_content: seg.is,
  edited_content: proposed,
  created_at: '2026-12-01 10:00:00',
  applied_at: null,
});

/**
 * Open the unit as this spec's reader (an admin, so a head editor), with every row virgin except: `own` (the reader's
 * own rejected edit), `ownQuestion` (the reader's own edit in discussion), `theirs` (another editor's rejected
 * edit), `ownAccepted` (the reader's own rejected edit on a row with an active acceptance) and `markup` (the reader's
 * own rejected edit whose reason and words hold markup) and `theirsQuestion` (another editor's edit in discussion).
 * `questionWords(seg)`, given, replaces the words of `ownQuestion`'s edit. Every discussion's comments GET answers
 * `comments` (an empty thread by default). Resolves to those rows and the writes the page tried.
 */
async function setUp(page, { questionWords, comments = [] } = {}) {
  await loginAs(page, 'admin', USER_ID, { username: USERNAME });
  const res = await page.request.get(MODULE_URL);
  expect(res.ok()).toBe(true);
  const data = await res.json();
  const text = data.segments.filter(
    (/** @type {any} */ s) =>
      s.hasTranslation && s.is && s.segmentType === 'para' && !/[[\]{}]/.test(s.en + s.is)
  );
  expect(text.length, 'rows to choose from').toBeGreaterThanOrEqual(6);
  const [own, ownQuestion, theirs, ownAccepted, markup, theirsQuestion] = text;
  const writes = [];
  await page.route(`**${MODULE_URL}`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const json = await response.json();
    json.otherPendingSegments = [];
    json.edits = {
      [own.segmentId]: [planted(own, 987701, 'rejected')],
      [ownQuestion.segmentId]: [
        planted(ownQuestion, 987702, 'discuss', {
          note: QUESTION,
          ...(questionWords ? { proposed: questionWords(ownQuestion) } : {}),
        }),
      ],
      [theirsQuestion.segmentId]: [
        planted(theirsQuestion, 987706, 'discuss', { note: QUESTION, editor: 'e2e-someone-else' }),
      ],
      [theirs.segmentId]: [planted(theirs, 987703, 'rejected', { editor: 'e2e-someone-else' })],
      [ownAccepted.segmentId]: [planted(ownAccepted, 987704, 'rejected')],
      [markup.segmentId]: [
        planted(markup, 987705, 'rejected', {
          note: MARKUP_REASON,
          proposed: `${markup.is} <b>feitt</b>`,
        }),
      ],
    };
    json.acceptances = {
      [ownAccepted.segmentId]: {
        id: 987801,
        accepted_by_username: 'e2e-someone-else',
        accepted_at: '2026-12-02 10:00:00',
      },
    };
    await route.fulfill({ response, json });
  });
  await page.route('**/api/segment-editor/**', (route) => {
    const method = route.request().method();
    if (method === 'GET') return route.fallback();
    writes.push({ url: route.request().url(), body: route.request().postDataJSON() });
    return route.fulfill({ status: 500, contentType: 'application/json', body: '{}' });
  });
  // Registered last, so it answers before the routes above: the planted edits have no thread on the server.
  await page.route('**/api/segment-editor/edit/*/comments', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ comments }),
    })
  );
  const background = Promise.all([
    page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/terms`)),
    page.waitForResponse((r) => r.url().endsWith(`${MODULE_URL}/repetitions`)),
  ]);
  await page.goto(`/editor?book=${BOOK}&chapter=${CHAPTER}&module=${MODULE}`);
  await expect(page.locator('#editor-container')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#segments-body tr').first()).toBeVisible({ timeout: 10000 });
  await background;
  return { own, ownQuestion, theirs, ownAccepted, markup, theirsQuestion, writes };
}

test.describe('IR-11 a returned row says why', () => {
  test("the reader's own rejected row shows who returned it, the reason and the proposed words, marked", async ({
    page,
  }) => {
    const { own, writes } = await setUp(page);
    const block = blockOf(page, own.segmentId);
    await expect(block).toHaveCount(1);
    await expect(block.locator('.returned-head')).toHaveText(`Hafnað af ${REVIEWER}`);
    await expect(block.locator('.returned-reason')).toHaveText(`Athugasemd: ${REASON}`);
    // The words are marked against the served text (seg.is): only the added words are an insertion.
    await expect(block.locator('.returned-words ins')).toHaveText(PROPOSED);
    await expect(block.locator('.returned-words del')).toHaveCount(0);
    await expect(block.locator('.returned-words')).toHaveText(`${own.is}${PROPOSED}`);
    expect(writes).toEqual([]);
  });

  test('a question names who asked', async ({ page }) => {
    const { ownQuestion } = await setUp(page);
    const block = blockOf(page, ownQuestion.segmentId);
    await expect(block.locator('.returned-head')).toHaveText(`Spurning frá ${REVIEWER}`);
    await expect(block.locator('.returned-reason')).toHaveText(`Athugasemd: ${QUESTION}`);
  });

  test('another editor\'s returned row draws no block, and keeps "Opna aftur" for a head editor', async ({
    page,
  }) => {
    const { theirs } = await setUp(page);
    await expect(rowOf(page, theirs.segmentId)).toHaveCount(1);
    await expect(blockOf(page, theirs.segmentId)).toHaveCount(0);
    await expect(rowOf(page, theirs.segmentId).locator('.btn-reopen')).toHaveCount(1);
  });

  test('"Opna aftur" is gone from the reader\'s own returned row (question 5)', async ({
    page,
  }) => {
    const { own, ownQuestion } = await setUp(page);
    await expect(blockOf(page, own.segmentId)).toHaveCount(1);
    await expect(rowOf(page, own.segmentId).locator('.btn-reopen')).toHaveCount(0);
    await expect(rowOf(page, ownQuestion.segmentId).locator('.btn-reopen')).toHaveCount(0);
  });

  test('with an active acceptance the row draws no block and no button, and keeps "Opna aftur"', async ({
    page,
  }) => {
    const { ownAccepted } = await setUp(page);
    await expect(rowOf(page, ownAccepted.segmentId).locator('.edit-status.accepted')).toHaveCount(
      1
    );
    await expect(blockOf(page, ownAccepted.segmentId)).toHaveCount(0);
    await expect(
      rowOf(page, ownAccepted.segmentId).locator('[data-action="useReturnedText"]')
    ).toHaveCount(0);
    await expect(rowOf(page, ownAccepted.segmentId).locator('.btn-reopen')).toHaveCount(1);
  });

  test('a reason and proposed words that hold markup are shown as text', async ({ page }) => {
    const { markup } = await setUp(page);
    const block = blockOf(page, markup.segmentId);
    await expect(block.locator('.returned-reason')).toHaveText(`Athugasemd: ${MARKUP_REASON}`);
    await expect(block.locator('img')).toHaveCount(0);
    await expect(block.locator('.returned-reason b, .returned-words b')).toHaveCount(0);
    await expect(block.locator('.returned-words ins')).toHaveText(' <b>feitt</b>');
    expect(await page.evaluate(() => /** @type {any} */ (window).__returnedXss)).toBeUndefined();
  });

  test('the button puts the proposed words in the box, and the save lists returned-restore with them', async ({
    page,
  }) => {
    const { own, writes } = await setUp(page);
    const button = blockOf(page, own.segmentId).locator('[data-action="useReturnedText"]');
    await expect(button).toHaveText(UI.returnedRow.useButton);
    // Not the row's edit button: specs and the keyboard find that one by .btn-edit.
    await expect(button).not.toHaveClass(/btn-edit/);
    await button.click();
    const row = rowOf(page, own.segmentId);
    await expect(row.locator('.edit-panel.active')).toHaveCount(1);
    await expect(row.locator('textarea')).toHaveValue(`${own.is}${PROPOSED}`);
    await expect(row.locator('textarea')).toBeFocused();

    await row.locator('[data-action="saveEdit"]').click();
    await expect.poll(() => writes.filter((w) => w.url.endsWith('/edit')).length).toBe(1);
    const save = writes.find((w) => w.url.endsWith('/edit'));
    expect(save.body.segmentId).toBe(own.segmentId);
    expect(save.body.editedContent).toBe(`${own.is}${PROPOSED}`);
    const items = (save.body.assists || []).filter(
      (/** @type {any} */ a) => a.itemType === 'returned-restore'
    );
    expect(items).toHaveLength(1);
    expect(items[0].source).toBe(null);
    expect(items[0].detail).toEqual({ text: `${own.is}${PROPOSED}` });
  });
});

test.describe('IR-19 the discussion window shows the text it is about', () => {
  /** Open `seg`'s discussion window from its row; resolves to the window's block. */
  async function openWindow(page, seg) {
    await rowOf(page, seg.segmentId).locator('[data-action="openDiscussion"]').click();
    const dlg = page.locator('#discussion-dialog');
    await expect(dlg).toBeVisible();
    await expect(dlg.locator('.discussion-thread li').first()).not.toHaveText(
      UI.discussion.loading
    );
    return dlg.locator('.returned-block.in-window');
  }

  test('the window shows the English and the proposed words marked, under its unchanged topic', async ({
    page,
  }) => {
    const { ownQuestion, writes } = await setUp(page);
    const block = await openWindow(page, ownQuestion);
    const dlg = page.locator('#discussion-dialog');
    await expect(dlg.locator('.discussion-topic')).toHaveText(`${REVIEWER}: ${QUESTION}`);
    await expect(block).toHaveCount(1);
    // The English as the row's English cell renders it.
    const rowEnglish = await rowOf(page, ownQuestion.segmentId)
      .locator('td.col-en .segment-content')
      .textContent();
    await expect(block.locator('.returned-en')).toHaveText((rowEnglish || '').trim());
    await expect(block.locator('.returned-words ins')).toHaveText(PROPOSED);
    await expect(block.locator('.returned-words')).toHaveText(`${ownQuestion.is}${PROPOSED}`);
    // The topic line already names who asked and why, and the box is in the row: the window repeats neither.
    await expect(
      block.locator('.returned-head, .returned-reason, [data-action="useReturnedText"]')
    ).toHaveCount(0);
    await expect(page.locator('#discussion-reply')).toBeFocused(); // as before IR-19
    expect(writes).toEqual([]);
  });

  test("the window's English is read as English (§C307 A4)", async ({ page }) => {
    const { ownQuestion } = await setUp(page);
    const block = await openWindow(page, ownQuestion);
    const lang = await block
      .locator('.returned-en')
      .evaluate((el) => (el.closest('[lang]') ? el.closest('[lang]').getAttribute('lang') : null));
    expect(lang).toBe('en');
  });

  test("another editor's discussed edit: the window shows its words too, as it shows its topic (§C210)", async ({
    page,
  }) => {
    const { theirsQuestion } = await setUp(page);
    await expect(blockOf(page, theirsQuestion.segmentId)).toHaveCount(0); // the row's block is the author's
    const block = await openWindow(page, theirsQuestion);
    await expect(block.locator('.returned-words ins')).toHaveText(PROPOSED);
  });

  test('a long text scrolls in its own box, and the reply box stays in view', async ({ page }) => {
    const { ownQuestion } = await setUp(page, {
      questionWords: (seg) => seg.is + ' orð'.repeat(900),
    });
    const block = await openWindow(page, ownQuestion);
    await expect(block).toHaveCount(1);
    await expect(page.locator('#discussion-reply')).toBeInViewport();
    await expect(page.locator('#discussion-send')).toBeInViewport();
    const scrolls = await block.evaluate((el) => el.scrollHeight > el.clientHeight + 1);
    expect(scrolls, 'the words box scrolls on its own').toBe(true);
    // A box that scrolls could take the focus when the window opens; the reply box keeps it, as before IR-19.
    await expect(page.locator('#discussion-reply')).toBeFocused();

    // A reply loads the thread again; the text is not written again, so where the reader had scrolled it stays.
    const top = await block.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      return el.scrollTop;
    });
    expect(top).toBeGreaterThan(0);
    await page.route('**/api/segment-editor/edit/*/comment', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
    );
    const reloaded = page.waitForResponse((r) => r.url().endsWith('/comments'));
    await page.locator('#discussion-reply').fill('Svar.');
    await page.locator('#discussion-send').click();
    await reloaded;
    await expect(page.locator('#discussion-reply')).toHaveValue('');
    expect(await block.evaluate((el) => el.scrollTop)).toBe(top);
  });

  test('markup in the proposed words is shown as text in the window', async ({ page }) => {
    const { ownQuestion } = await setUp(page, { questionWords: (seg) => `${seg.is} <b>feitt</b>` });
    const block = await openWindow(page, ownQuestion);
    await expect(block.locator('.returned-words ins')).toHaveText(' <b>feitt</b>');
    await expect(block.locator('b')).toHaveCount(0);
  });
});

test.describe('IR-19 the reply box stays in view on a small screen', () => {
  test('a long text and a long thread at 1024 × 600: the reply box and Send are in view', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 600 });
    const comments = Array.from({ length: 30 }, (_, i) => ({
      id: 990000 + i,
      username: 'e2e-someone-else',
      comment: `Svar númer ${i + 1}, nokkuð langt svo að það taki pláss í þræðinum.`,
      created_at: '2026-12-02 10:00:00',
    }));
    const { ownQuestion } = await setUp(page, {
      questionWords: (seg) => seg.is + ' orð'.repeat(900),
      comments,
    });
    await rowOf(page, ownQuestion.segmentId).locator('[data-action="openDiscussion"]').click();
    const dlg = page.locator('#discussion-dialog');
    await expect(dlg.locator('.discussion-comment')).toHaveCount(30);
    await expect(dlg.locator('.returned-block.in-window')).toHaveCount(1);
    await expect(page.locator('#discussion-reply')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('#discussion-send')).toBeInViewport({ ratio: 1 });
  });
});

test.describe('IR-11 the button asks before it replaces changed text', () => {
  test('a box with changed text asks first: cancelled it keeps the text, confirmed it puts the words back', async ({
    page,
  }) => {
    const { own } = await setUp(page);
    const row = rowOf(page, own.segmentId);
    await pressInRow(row.locator('.btn-edit'));
    const typed = `${own.is} breytt`;
    await row.locator('textarea').fill(typed);
    const asked = [];
    let answer = false;
    page.on('dialog', (d) => {
      asked.push(d.message());
      return answer ? d.accept() : d.dismiss();
    });
    const button = blockOf(page, own.segmentId).locator('[data-action="useReturnedText"]');
    await button.click();
    await expect.poll(() => asked).toEqual([UI.confirm.discardChanges]);
    await expect(row.locator('textarea')).toHaveValue(typed);
    answer = true;
    await button.click();
    await expect(row.locator('textarea')).toHaveValue(`${own.is}${PROPOSED}`);
    expect(asked).toEqual([UI.confirm.discardChanges, UI.confirm.discardChanges]);
  });
});
