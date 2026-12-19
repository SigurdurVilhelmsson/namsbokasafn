/**
 * Úthlutanir: one assignee per chapter ([USER] 2026-11-14; interface audit 2026-11-13, AS-01 and AS-02).
 *
 * Before: changing a chapter's dropdown from one editor to another added a second assignee, the page went on
 * showing one name, and "— Óúthlutað —" removed one of the two at a time.
 *
 * The two editors and chapter 9's two rows come from seed-fixture.js. This spec owns chapters 3 and 7 to 21 of
 * efnafraedi-2e's assignments: each test uses chapters of its own, and those it does not save in must start empty.
 *
 * IR-22 (design three, 2026-12-13): a choice in a chapter's box is saved only by that row's "Vista", and "Hætta
 * við" puts the saved choice back. Before, the choice itself saved, so an arrow key in a box could empty a chapter or
 * give it to someone else.
 *
 * The assign gate (G1.13 spec §6.5) gives a chemistry chapter only to an editor with a consent decision and a
 * licence clause on record, which seed-fixture.js plants for both, and only while the book is served from the Fable
 * layer (server/lib/servedLayer.js; spec of 2026-11-24, §6.7), which chemistry is. The gate no longer reads the
 * suggestion view's switch. This spec still runs in playwright.config.js's `chromium-after-switch-on` project, after
 * the project that runs suggestion-view.spec.js, an ordering kept from when it did. An editor the gate refuses
 * is a disabled line "Name — reason" in the dropdown, so a refusal shows here as a missing label.
 */
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');

const BOOK = 'efnafraedi-2e';
const EDITOR_A = 'E2E Úthlutun A';
const EDITOR_B = 'E2E Úthlutun B';
const OTHER_BOOK = 'e2e-onnur-bok';

/** The names holding a chapter, as the server has them. */
async function holders(page, chapter) {
  const res = await page.request.get('/api/admin/assignments/' + BOOK);
  expect(res.ok()).toBe(true);
  const data = await res.json();
  return data.assignments
    .filter((a) => a.chapter === chapter)
    .map((a) => a.user_name)
    .sort();
}

const selectFor = (page, chapter) =>
  page.locator('select.assign-select[data-chapter="' + chapter + '"]');
const shownIn = (page, chapter) => selectFor(page, chapter).locator('option:checked');
const rowOf = (page, chapter) => page.locator('tr', { has: selectFor(page, chapter) });
// Hidden buttons (`visibility: hidden`) are out of the accessibility tree, so these find only buttons on show.
const saveIn = (page, chapter) =>
  rowOf(page, chapter).getByRole('button', { name: 'Vista', exact: true });
const cancelIn = (page, chapter) =>
  rowOf(page, chapter).getByRole('button', { name: 'Hætta við', exact: true });
const otherBookBoxes = (page) =>
  page.locator('select.assign-select[data-book="' + OTHER_BOOK + '"]');
const chemistryBoxes = (page) => page.locator('select.assign-select[data-book="' + BOOK + '"]');

/** The page's next read of the chemistry table. */
const reloadOf = (page) =>
  page.waitForResponse(
    (r) => r.url().endsWith('/api/admin/assignments/' + BOOK) && r.request().method() === 'GET'
  );

/** Each listed editor's id, by name. */
async function editorIds(page) {
  const res = await page.request.get('/api/admin/assignments/' + BOOK);
  expect(res.ok()).toBe(true);
  return Object.fromEntries((await res.json()).editors.map((e) => [e.name, e.id]));
}

/** Give a chapter to an editor through the API, as another head editor's tab would. */
async function giveThroughApi(page, chapter, name) {
  const ids = await editorIds(page);
  const res = await page.request.post('/api/admin/assignments/' + BOOK + '/' + chapter, {
    data: { userId: ids[name] },
  });
  expect(res.ok(), await res.text()).toBe(true);
}

/**
 * A second book in the book box, answered by stubs. Nothing of it reaches the server's tables, so no spec has to own
 * it.
 */
async function stubOtherBook(page) {
  await page.route('**/api/books/list', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: {
        ...body,
        books: [...(body.books || []), { slug: OTHER_BOOK, label: 'E2E Önnur bók' }],
      },
    });
  });
  // Its one chapter has chemistry's number 19 and chemistry's editors, nobody on it: the shape in which a choice
  // left over from chemistry could land in the wrong book.
  await page.route('**/api/admin/assignments/' + OTHER_BOOK, async (route) => {
    const response = await route.fetch({ url: route.request().url().replace(OTHER_BOOK, BOOK) });
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, assignments: [], chapterProgress: {} } });
  });
  await page.route('**/api/segment-editor/' + OTHER_BOOK + '/chapters', (route) =>
    route.fulfill({ json: { chapters: [{ chapter: 19, title: 'Prófkafli' }] } })
  );
}

async function openAssignments(page) {
  await loginAs(page, 'admin');
  await page.goto('/assignments?book=' + BOOK);
  await expect(selectFor(page, 7)).toBeVisible();
}

/** Choose a line of a chapter's dropdown, press the row's "Vista" and wait for the page to have reloaded its table. */
async function choose(page, chapter, label) {
  const reloaded = reloadOf(page);
  await selectFor(page, chapter).selectOption({ label });
  await saveIn(page, chapter).click();
  await reloaded;
}

test.describe('Úthlutanir: one assignee per chapter', () => {
  // Fail here, with the cause, rather than as a timeout on a label the gate has disabled.
  test.beforeAll(async ({ browser }) => {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await loginAs(page, 'admin');
      const res = await page.request.get('/api/admin/books/' + BOOK + '/suggestion-view');
      expect(res.ok(), await res.text()).toBe(true);
      expect(
        (await res.json()).enabled,
        'the suggestion view must be on before this spec assigns (spec §6.5). It runs in the ' +
          '`chromium-after-switch-on` project, which depends on `chromium`, where suggestion-view.spec.js ' +
          'switches the view on: run the whole suite (CI=1 npm run test:e2e), not this file with --no-deps'
      ).toBe(true);
    } finally {
      await context.close();
    }
  });

  test('choosing another editor replaces the first; "— Óúthlutað —" then leaves nobody', async ({
    page,
  }) => {
    await openAssignments(page);

    await choose(page, 7, EDITOR_A);
    await expect(shownIn(page, 7)).toHaveText(EDITOR_A);
    expect(await holders(page, 7)).toEqual([EDITOR_A]);

    await choose(page, 7, EDITOR_B);
    await expect(shownIn(page, 7)).toHaveText(EDITOR_B);
    expect(await holders(page, 7)).toEqual([EDITOR_B]);

    await choose(page, 7, '— Óúthlutað —');
    await expect(shownIn(page, 7)).toHaveText('— Óúthlutað —');
    expect(await holders(page, 7)).toEqual([]);
  });

  test('a chapter that holds two editors names both, and choosing one keeps only that one', async ({
    page,
  }) => {
    await openAssignments(page);
    expect(await holders(page, 9)).toEqual([EDITOR_A, EDITOR_B]);

    const row = page.locator('tr', { has: selectFor(page, 9) });
    const note = row.locator('.assign-several');
    await expect(note).toContainText(EDITOR_A);
    await expect(note).toContainText(EDITOR_B);
    // No name is shown as the choice made while two hold the chapter.
    await expect(shownIn(page, 9)).toHaveText('— Veldu einn —');

    // "Hætta við" here puts back a line that cannot be chosen, and the note stays.
    await selectFor(page, 9).selectOption({ label: EDITOR_B });
    await cancelIn(page, 9).click();
    await expect(shownIn(page, 9)).toHaveText('— Veldu einn —');
    await expect(note).toContainText(EDITOR_B);
    expect(await holders(page, 9)).toEqual([EDITOR_A, EDITOR_B]);

    await choose(page, 9, EDITOR_A);
    await expect(shownIn(page, 9)).toHaveText(EDITOR_A);
    await expect(
      page.locator('tr', { has: selectFor(page, 9) }).locator('.assign-several')
    ).toHaveCount(0);
    expect(await holders(page, 9)).toEqual([EDITOR_A]);
  });

  test("Stjórnandi's user dialog takes a chapter from its holder and names the previous editor", async ({
    page,
  }) => {
    await loginAs(page, 'admin');
    const list = await (await page.request.get('/api/admin/assignments/' + BOOK)).json();
    const editorA = list.editors.find((e) => e.name === EDITOR_A);
    const given = await page.request.post('/api/admin/assignments/' + BOOK + '/8', {
      data: { userId: editorA.id },
    });
    expect(given.ok()).toBe(true);
    expect(await holders(page, 8)).toEqual([EDITOR_A]);

    await page.goto('/admin');
    await page.locator('#users-tbody tr', { hasText: EDITOR_B }).click();
    // The seed links efnafraedi-2e to a catalogue row (books-chapter-status.spec.js), so /api/admin/books lists
    // it and the dialog already offers it. The option is still added here, now a harmless duplicate kept for
    // determinism. What is under test is what the dialog does with the answer.
    await page.locator('#assign-book').evaluate((el, slug) => el.add(new Option(slug, slug)), BOOK);
    await page.selectOption('#assign-book', BOOK);
    await page.fill('#assign-chapter', '8');
    await page.getByRole('button', { name: 'Úthluta', exact: true }).click();

    await expect(page.locator('.admin-toast').last()).toContainText(
      'Fyrri yfirlesari: ' + EDITOR_A
    );
    expect(await holders(page, 8)).toEqual([EDITOR_B]);
  });

  test('the page says where editors come from only when the list is held to book access', async ({
    page,
  }) => {
    await openAssignments(page);
    await expect(page.locator('#assign-editors-hint')).toBeHidden();

    // The same answer with the server's flag set: the hint appears.
    await page.route('**/api/admin/assignments/' + BOOK, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({ response, json: { ...body, editorsLimited: true } });
    });
    await page.reload();
    await expect(selectFor(page, 7)).toBeVisible();
    await expect(page.locator('#assign-editors-hint')).toBeVisible();
    await expect(page.locator('#assign-editors-hint')).toContainText('bókaheimild');
  });

  test('an arrow key in a box sends nothing, and "Vista" and "Hætta við" appear', async ({
    page,
  }) => {
    await openAssignments(page);
    const sent = [];
    page.on('request', (r) => {
      if (r.method() !== 'GET' && r.url().includes('/api/admin/assignments/')) sent.push(r.url());
    });
    await selectFor(page, 10).focus();
    await page.keyboard.press('ArrowDown');

    await expect(saveIn(page, 10)).toBeVisible();
    await expect(cancelIn(page, 10)).toBeVisible();
    await expect(shownIn(page, 10)).not.toHaveText('— Óúthlutað —');
    expect(sent).toEqual([]);
    expect(await holders(page, 10)).toEqual([]);
  });

  test('"Hætta við" puts the saved choice back, hides both buttons and leaves the focus in the box', async ({
    page,
  }) => {
    await openAssignments(page);
    await selectFor(page, 10).selectOption({ label: EDITOR_A });
    await cancelIn(page, 10).click();

    await expect(shownIn(page, 10)).toHaveText('— Óúthlutað —');
    await expect(saveIn(page, 10)).toBeHidden();
    await expect(cancelIn(page, 10)).toBeHidden();
    await expect(selectFor(page, 10)).toBeFocused();
    expect(await holders(page, 10)).toEqual([]);
  });

  test('choosing the saved line again hides the buttons', async ({ page }) => {
    await openAssignments(page);
    await selectFor(page, 10).selectOption({ label: EDITOR_A });
    await expect(saveIn(page, 10)).toBeVisible();
    await selectFor(page, 10).selectOption({ label: '— Óúthlutað —' });

    await expect(saveIn(page, 10)).toBeHidden();
    await expect(cancelIn(page, 10)).toBeHidden();
  });

  test('"Vista" saves the choice, names the editor it replaced and returns the focus to the box', async ({
    page,
  }) => {
    await openAssignments(page);
    await giveThroughApi(page, 11, EDITOR_A);
    await page.reload();
    await expect(shownIn(page, 11)).toHaveText(EDITOR_A);

    await selectFor(page, 11).selectOption({ label: EDITOR_B });
    const reloaded = reloadOf(page);
    await saveIn(page, 11).click();
    await reloaded;

    await expect(page.locator('.toast')).toHaveText(
      'Úthlutun uppfærð. Fyrri yfirlesari: ' + EDITOR_A
    );
    await expect(shownIn(page, 11)).toHaveText(EDITOR_B);
    await expect(saveIn(page, 11)).toBeHidden();
    await expect(selectFor(page, 11)).toBeFocused();
    expect(await holders(page, 11)).toEqual([EDITOR_B]);
  });

  test('a replacement of more than one editor names them all', async ({ page }) => {
    await openAssignments(page);
    await page.route('**/api/admin/assignments/' + BOOK + '/12', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({
            json: {
              success: true,
              replaced: [
                { id: 901, name: 'E2E Fyrri' },
                { id: 902, name: null },
              ],
            },
          })
        : route.continue()
    );
    await selectFor(page, 12).selectOption({ label: EDITOR_A });
    await saveIn(page, 12).click();

    await expect(page.locator('.toast')).toHaveText(
      'Úthlutun uppfærð. Fyrri yfirlesarar: E2E Fyrri, Notandi 902'
    );
  });

  test('leaving a chapter with nobody says only that it was saved', async ({ page }) => {
    await openAssignments(page);
    await giveThroughApi(page, 18, EDITOR_A);
    await page.reload();
    await expect(shownIn(page, 18)).toHaveText(EDITOR_A);

    await choose(page, 18, '— Óúthlutað —');

    await expect(page.locator('.toast')).toHaveText('Úthlutun uppfærð');
    expect(await holders(page, 18)).toEqual([]);
  });

  test('the buttons keep their place: nothing moves when they appear, and Tab passes them while hidden', async ({
    page,
  }) => {
    await openAssignments(page);
    const box = selectFor(page, 13);
    const link = rowOf(page, 13).getByRole('link', { name: /^Opna/ });
    await box.focus();
    await page.keyboard.press('Tab');
    await expect(link).toBeFocused();
    const where = async () => ({
      box: await box.boundingBox(),
      link: await link.boundingBox(),
      row: await rowOf(page, 13).boundingBox(),
    });
    const before = await where();

    await box.selectOption({ label: EDITOR_A });
    await expect(saveIn(page, 13)).toBeVisible();

    expect(await where()).toEqual(before);
  });

  test('an unsaved choice in another row stays through the redraw after a save', async ({
    page,
  }) => {
    await openAssignments(page);
    await selectFor(page, 14).selectOption({ label: EDITOR_A });
    await choose(page, 15, EDITOR_B);

    await expect(shownIn(page, 14)).toHaveText(EDITOR_A);
    await expect(saveIn(page, 14)).toBeVisible();
    expect(await holders(page, 14)).toEqual([]);
    expect(await holders(page, 15)).toEqual([EDITOR_B]);
  });

  test('an unsaved choice is dropped at the redraw when its chapter has changed hands', async ({
    page,
  }) => {
    await openAssignments(page);
    await selectFor(page, 16).selectOption({ label: EDITOR_A });
    await giveThroughApi(page, 16, EDITOR_B);
    await choose(page, 17, EDITOR_A);

    await expect(shownIn(page, 16)).toHaveText(EDITOR_B);
    await expect(saveIn(page, 16)).toBeHidden();
  });

  test('an unsaved choice is dropped at the redraw when its line can no longer be chosen', async ({
    page,
  }) => {
    await openAssignments(page);
    await selectFor(page, 20).selectOption({ label: EDITOR_A });
    // From here on the server's answer says the assign gate refuses editor A.
    await page.route('**/api/admin/assignments/' + BOOK, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch();
      const body = await response.json();
      const editors = body.editors.map((e) =>
        e.name === EDITOR_A ? { ...e, refusal: 'e2e-refused' } : e
      );
      await route.fulfill({ response, json: { ...body, editors } });
    });
    await choose(page, 21, EDITOR_B);

    await expect(shownIn(page, 20)).toHaveText('— Óúthlutað —');
    await expect(saveIn(page, 20)).toBeHidden();
  });

  test('a refused save shows the reason and puts the saved choice back', async ({ page }) => {
    await openAssignments(page);
    await page.route('**/api/admin/assignments/' + BOOK + '/3', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({
            status: 409,
            json: {
              error: 'refused',
              code: 'ASSIGNMENT_REFUSED',
              message: 'E2E: ekki hægt að úthluta',
            },
          })
        : route.continue()
    );
    await selectFor(page, 3).selectOption({ label: EDITOR_A });
    const reloaded = reloadOf(page);
    await saveIn(page, 3).click();
    await reloaded;

    await expect(page.locator('.toast')).toHaveText('E2E: ekki hægt að úthluta');
    await expect(shownIn(page, 3)).toHaveText('— Óúthlutað —');
    await expect(saveIn(page, 3)).toBeHidden();
  });

  test('a change of book drops the unsaved choices', async ({ page }) => {
    await loginAs(page, 'admin');
    await stubOtherBook(page);
    await page.goto('/assignments?book=' + BOOK);
    await expect(selectFor(page, 19)).toBeVisible();
    await selectFor(page, 19).selectOption({ label: EDITOR_A });

    await page.locator('#book-select').selectOption(OTHER_BOOK);
    await expect(otherBookBoxes(page)).toHaveCount(1);
    await expect(otherBookBoxes(page).locator('option:checked')).toHaveText('— Óúthlutað —');
    await expect(saveIn(page, 19)).toBeHidden();
    await page.locator('#book-select').selectOption(BOOK);

    await expect(shownIn(page, 19)).toHaveText('— Óúthlutað —');
    await expect(saveIn(page, 19)).toBeHidden();
    expect(await holders(page, 19)).toEqual([]);
  });

  test('an answer for a book no longer chosen is not drawn', async ({ page }) => {
    await loginAs(page, 'admin');
    await stubOtherBook(page);
    let release;
    const held = new Promise((resolve) => (release = resolve));
    let holding = true;
    await page.route('**/api/admin/assignments/' + BOOK, async (route) => {
      if (route.request().method() !== 'GET' || !holding) return route.continue();
      holding = false;
      await held;
      await route.continue();
    });
    await page.goto('/assignments?book=' + BOOK);
    await page.locator('#book-select').selectOption(OTHER_BOOK);
    await expect(otherBookBoxes(page)).toHaveCount(1);

    const late = reloadOf(page);
    release();
    await late;
    // The page's own handling of that answer is a few tasks behind its arrival.
    await page.waitForTimeout(300);

    await expect(chemistryBoxes(page)).toHaveCount(0);
    await expect(otherBookBoxes(page)).toHaveCount(1);
  });

  test('an error for a book no longer chosen is not written on the page', async ({ page }) => {
    await loginAs(page, 'admin');
    await stubOtherBook(page);
    let release;
    const held = new Promise((resolve) => (release = resolve));
    let holding = true;
    await page.route('**/api/admin/assignments/' + BOOK, async (route) => {
      if (route.request().method() !== 'GET' || !holding) return route.continue();
      holding = false;
      await held;
      await route.fulfill({ status: 500, json: { error: 'E2E: villa í gömlu svari' } });
    });
    await page.goto('/assignments?book=' + BOOK);
    await page.locator('#book-select').selectOption(OTHER_BOOK);
    await expect(otherBookBoxes(page)).toHaveCount(1);

    const late = reloadOf(page);
    release();
    await late;
    await page.waitForTimeout(300);

    await expect(page.locator('#assignments-loading')).not.toContainText(
      'E2E: villa í gömlu svari'
    );
    await expect(otherBookBoxes(page)).toHaveCount(1);
  });

  test('the page does not scroll sideways at 1280 px with the buttons beside the boxes', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openAssignments(page);
    await selectFor(page, 13).selectOption({ label: EDITOR_A });
    await expect(saveIn(page, 13)).toBeVisible();

    const sideways = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(sideways).toBe(0);
  });
});
