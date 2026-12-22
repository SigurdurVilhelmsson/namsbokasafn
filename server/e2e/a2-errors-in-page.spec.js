// @ts-check
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');
const { pressInRow } = require('./helpers/rows');
const { rewriteUnitAnswer } = require('./helpers/unit-answer');

const UI = new Function(
  `${fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'ui-strings.js'), 'utf8')}; return UI;`
)();

/**
 * §C307 A2, ruling W3 (a): the segment editor's errors are shown in the page, never in a browser pop-up. An error is
 * a lasting notice in IR-18's frame at the top of the window (saveRetry.showToast, kind 'error'): it stays until it is
 * closed, so a reload of the unit does not take it away. In the discussion window, which is modal, it is a line inside
 * the window. The page's decisions (confirm, prompt) stay native until after the study (W3 (a)).
 *
 * Each test records every native dialog the page opens. The control that the record works is the native confirm of
 * "Merkja sem lokið", which W3 (a) keeps.
 *
 * READ-ONLY: the unit is the fixture unit, opened as an admin (who may write), and every write is answered here.
 */
const FIXTURE = { book: '__e2e-fixture__', chapter: '1', module: 'm68664' };
const ADMIN = { id: 88741, username: 'e2e-a2-admin' };
const apiOf = (u) => `/api/segment-editor/${u.book}/${u.chapter}/${u.module}`;
const ERROR_NOTICE = '#toast-container .toast-error';

/** Every native dialog the page opens, by type and text; each is dismissed. */
function recordDialogs(page) {
  const seen = [];
  page.on('dialog', (d) => {
    seen.push(`${d.type()}:${d.message()}`);
    d.dismiss().catch(() => {});
  });
  return seen;
}

/** The unit's answer says the reader may write, and `more` plants anything else. Register before opening. */
const rewriteUnit = (page, more = () => {}) =>
  rewriteUnitAnswer(page, apiOf(FIXTURE), (json) => {
    json.mayWrite = true;
    more(json);
  });

/** Answer one write of the unit with `status` and `json`; every other request goes on. */
async function answerWrite(page, suffix, status, json) {
  const sent = [];
  await page.route(
    (url) => url.pathname === apiOf(FIXTURE) + suffix,
    (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      sent.push(suffix);
      return route.fulfill({ status, json });
    }
  );
  return sent;
}

const rowWithEdit = (page) =>
  page
    .locator('#segments-body tr[data-segment-id]')
    .filter({ has: page.locator('.btn-edit') })
    .first();

async function openUnit(page) {
  await page.goto(
    `/editor?book=${FIXTURE.book}&chapter=${FIXTURE.chapter}&module=${FIXTURE.module}`
  );
  await expect(rowWithEdit(page)).toBeVisible({ timeout: 15000 });
}

/** Open the first editable row's pane and change its text; returns the row. */
async function typeInPane(page) {
  const row = rowWithEdit(page);
  await pressInRow(row.locator('.btn-edit'));
  const box = row.locator('textarea[id^="textarea-"]');
  await expect(box).toBeVisible();
  await box.fill('e2e-a2 breyttur texti');
  return row;
}

/** The unit's next GET: the reload a refusal starts. */
const nextUnitGet = (page) =>
  page.waitForResponse(
    (r) => r.request().method() === 'GET' && new URL(r.url()).pathname === apiOf(FIXTURE)
  );

test.beforeEach(async ({ page }) => {
  await loginAs(page, 'admin', ADMIN.id, { username: ADMIN.username });
});

test('a refused save says so in the page, the notice outlasts the reload, and no dialog opens', async ({
  page,
}) => {
  const dialogs = recordDialogs(page);
  await rewriteUnit(page);
  // A 409 whose code keeps no text: the page says why and reloads the unit (saveEdit's "any other 409").
  const sent = await answerWrite(page, '/edit', 409, {
    error: 'E2E_A2',
    message: 'Prófun A2: vistun hafnað.',
  });
  await openUnit(page);
  const row = await typeInPane(page);
  const reload = nextUnitGet(page);
  await row.locator('.edit-controls .btn-primary').click();
  await reload;
  expect(sent).toEqual(['/edit']);
  const notice = page.locator(ERROR_NOTICE, { hasText: 'Prófun A2: vistun hafnað.' });
  await expect(notice).toBeVisible();
  // Lasting: it has a close button, and it is still there after the reload has redrawn the rows.
  await expect(notice.locator('.toast-close')).toHaveCount(1);
  await expect(rowWithEdit(page)).toBeVisible();
  await expect(notice).toBeVisible();
  expect(dialogs).toEqual([]);
  await notice.locator('.toast-close').click();
  await expect(notice).toHaveCount(0);
});

test('an acceptance the server refuses says so in the page, and no dialog opens', async ({
  page,
}) => {
  const dialogs = recordDialogs(page);
  await rewriteUnit(page);
  const sent = await answerWrite(page, '/accept', 409, { error: 'Prófun A2: samþykkt hafnað.' });
  await openUnit(page);
  const row = page
    .locator('#segments-body tr[data-segment-id]')
    .filter({ has: page.locator('.btn-accept[data-mode="single"]') })
    .first();
  const reload = nextUnitGet(page);
  await pressInRow(row.locator('.btn-accept[data-mode="single"]'));
  await reload;
  expect(sent).toEqual(['/accept']);
  await expect(
    page.locator(ERROR_NOTICE, { hasText: 'Prófun A2: samþykkt hafnað.' })
  ).toBeVisible();
  expect(dialogs).toEqual([]);
});

test('"Merkja sem lokið" with unsaved text says so in the page, and no dialog opens', async ({
  page,
}) => {
  const dialogs = recordDialogs(page);
  await rewriteUnit(page);
  const sent = await answerWrite(page, '/done', 409, { error: 'E2E_A2' });
  await openUnit(page);
  await typeInPane(page);
  await page.locator('#btn-done').click();
  await expect(page.locator(ERROR_NOTICE, { hasText: UI.alert.doneUnsaved })).toBeVisible();
  expect(dialogs).toEqual([]);
  expect(sent).toEqual([]);
});

test('the same error again is a new notice in the frame, not a count on the first', async ({
  page,
}) => {
  const dialogs = recordDialogs(page);
  await rewriteUnit(page);
  await answerWrite(page, '/done', 409, { error: 'E2E_A2' });
  await openUnit(page);
  await typeInPane(page);
  const notice = page.locator(ERROR_NOTICE, { hasText: UI.alert.doneUnsaved });
  await page.locator('#btn-done').click();
  await expect(notice).toBeVisible();
  await notice.evaluate((n) => {
    n.e2eFirst = true;
  });
  await page.locator('#btn-done').click();
  // One notice with the text, and it is a new node: added to the frame (a live region) again, so it is drawn and heard
  // again, as each alert was. IR-18 alone counts a repeat on the first notice (data-shown 2), which nobody sees or hears.
  await expect
    .poll(() => notice.evaluate((n) => [n.e2eFirst === true, n.dataset.shown]))
    .toEqual([false, '1']);
  await expect(notice).toHaveCount(1);
  expect(dialogs).toEqual([]);
});

test('control: with nothing unsaved, "Merkja sem lokið" still asks in a native confirm (W3 (a))', async ({
  page,
}) => {
  const dialogs = recordDialogs(page);
  await rewriteUnit(page);
  const sent = await answerWrite(page, '/done', 409, { error: 'E2E_A2' });
  await openUnit(page);
  await page.locator('#btn-done').click();
  await expect.poll(() => dialogs).toEqual([`confirm:${UI.confirm.markDone}`]);
  // Dismissed: nothing is sent, and no notice comes.
  expect(sent).toEqual([]);
  await expect(page.locator(ERROR_NOTICE)).toHaveCount(0);
});

/** A returned edit in discussion on the first row with Icelandic text, so its row offers the discussion button. */
const DISCUSS_ID = 990401;
function plantDiscussion(json) {
  const seg = json.segments.find((s) => s.hasTranslation);
  json.edits[seg.segmentId] = [
    {
      id: DISCUSS_ID,
      book: FIXTURE.book,
      chapter: Number(FIXTURE.chapter),
      module_id: FIXTURE.module,
      segment_id: seg.segmentId,
      original_content: seg.is,
      edited_content: `${seg.is} (e2e-a2)`,
      category: null,
      editor_note: null,
      status: 'discuss',
      editor_id: 'e2e-a2-other',
      editor_username: 'e2e-a2-other',
      reviewer_id: 'e2e-a2-head',
      reviewer_username: 'e2e-a2-head',
      reviewer_note: 'Hvers vegna?',
      created_at: '2026-12-01 10:00:00',
      reviewed_at: '2026-12-01 11:00:00',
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
    },
  ];
  return seg;
}
const COMMENTS = `/api/segment-editor/edit/${DISCUSS_ID}/comments`;
const COMMENT = `/api/segment-editor/edit/${DISCUSS_ID}/comment`;

async function openDiscussion(page) {
  let seg = null;
  await rewriteUnit(page, (json) => {
    seg = plantDiscussion(json);
  });
  await openUnit(page);
  const opener = page.locator(
    `#segments-body tr[data-segment-id="${seg.segmentId}"] [data-action="openDiscussion"]`
  );
  await opener.click();
  const dlg = page.locator('#discussion-dialog');
  await expect(dlg).toBeVisible();
  return { dlg, opener };
}

test('the discussion window that cannot load its thread says so inside the window, and no dialog opens', async ({
  page,
}) => {
  const dialogs = recordDialogs(page);
  await page.route(
    (url) => url.pathname === COMMENTS,
    (route) => route.fulfill({ status: 500, json: { error: 'Prófun A2: umræðan fékkst ekki.' } })
  );
  const { dlg } = await openDiscussion(page);
  const line = dlg.locator('.discussion-error');
  await expect(line).toHaveText(UI.common.errorPrefix + 'Prófun A2: umræðan fékkst ekki.');
  await expect(line).toBeVisible();
  await expect(line).toHaveAttribute('role', 'alert');
  // In the window, not behind it: the window is modal, and the page behind it is inert.
  await expect(page.locator(ERROR_NOTICE)).toHaveCount(0);
  expect(dialogs).toEqual([]);
});

test('a reply the server refuses says so inside the window, which stays open with the reply', async ({
  page,
}) => {
  const dialogs = recordDialogs(page);
  await page.route(
    (url) => url.pathname === COMMENTS,
    (route) => route.fulfill({ status: 200, json: { comments: [] } })
  );
  await page.route(
    (url) => url.pathname === COMMENT,
    (route) => route.fulfill({ status: 500, json: { error: 'Prófun A2: svari hafnað.' } })
  );
  const { dlg } = await openDiscussion(page);
  await dlg.locator('#discussion-reply').fill('e2e-a2 svar');
  await dlg.locator('#discussion-send').click();
  await expect(dlg.locator('.discussion-error')).toHaveText(
    UI.common.errorPrefix + 'Prófun A2: svari hafnað.'
  );
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('#discussion-reply')).toHaveValue('e2e-a2 svar');
  expect(dialogs).toEqual([]);
});

test('control: a thread that loads leaves the window’s error line empty', async ({ page }) => {
  const dialogs = recordDialogs(page);
  const loaded = page.waitForResponse((r) => new URL(r.url()).pathname === COMMENTS);
  await page.route(
    (url) => url.pathname === COMMENTS,
    (route) => route.fulfill({ status: 200, json: { comments: [] } })
  );
  const { dlg } = await openDiscussion(page);
  await loaded;
  await expect(dlg.locator('.discussion-error')).toHaveText('');
  expect(dialogs).toEqual([]);
});

test('the window’s error line is empty when the window is opened again', async ({ page }) => {
  let fail = true;
  await page.route(
    (url) => url.pathname === COMMENTS,
    (route) =>
      fail
        ? route.fulfill({ status: 500, json: { error: 'Prófun A2: umræðan fékkst ekki.' } })
        : route.fulfill({ status: 200, json: { comments: [] } })
  );
  const { dlg, opener } = await openDiscussion(page);
  const line = dlg.locator('.discussion-error');
  await expect(line).toHaveText(UI.common.errorPrefix + 'Prófun A2: umræðan fékkst ekki.');
  await dlg.locator('#discussion-close').click();
  await expect(dlg).toBeHidden();
  fail = false;
  const loaded = page.waitForResponse(
    (r) => new URL(r.url()).pathname === COMMENTS && r.status() === 200
  );
  await opener.click();
  await loaded;
  await expect(dlg).toBeVisible();
  await expect(line).toHaveText('');
});

test('a reply sent again empties the error line while it is on its way, so the same error is said again', async ({
  page,
}) => {
  await page.route(
    (url) => url.pathname === COMMENTS,
    (route) => route.fulfill({ status: 200, json: { comments: [] } })
  );
  /** @type {() => void} */
  let release = () => {};
  let sends = 0;
  await page.route(
    (url) => url.pathname === COMMENT,
    async (route) => {
      sends += 1;
      if (sends === 2) await new Promise((r) => (release = r));
      return route.fulfill({ status: 500, json: { error: 'Prófun A2: svari hafnað.' } });
    }
  );
  const { dlg } = await openDiscussion(page);
  const line = dlg.locator('.discussion-error');
  const said = UI.common.errorPrefix + 'Prófun A2: svari hafnað.';
  await dlg.locator('#discussion-reply').fill('e2e-a2 svar');
  await dlg.locator('#discussion-send').click();
  await expect(line).toHaveText(said);
  await dlg.locator('#discussion-send').click();
  await expect.poll(() => sends).toBe(2);
  // On its way: the line is empty, so the answer's text is a change the alert region announces, even the same text.
  await expect(line).toHaveText('');
  release();
  await expect(line).toHaveText(said);
});
