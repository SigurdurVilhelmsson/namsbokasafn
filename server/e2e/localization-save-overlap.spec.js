// @ts-check
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');

/**
 * The localization editor (Pass 2) sends one save of a segment at a time (§C218, the follow-up to ruling R14, ordered
 * by [USER] 2026-12-12 as D16 A).
 *
 * A failed save waits for an answer about who is signed in before it is queued for retry. A newer save of the same
 * segment that landed during that wait was followed by the replay of the older one, which put the older text back.
 * Three senders save a segment: its own button, "Vista allt" and the 60 s autosave. Each pair that can overlap is
 * tested here ("Vista allt" and the autosave already exclude each other).
 *
 * A press that is not sent must not cost the text it was meant for. So when a save lands, text typed after it was sent
 * is still unsaved: marked so, counted, kept in the draft, and sent by the next press.
 *
 * The unit's endpoints are STUBBED with page.route, as localization-drafts-per-person.spec.js does. The stub keeps what
 * a server would hold: `landed` lists each segment's text in the order the stub accepted it. `sent` lists every request.
 *
 * The person ids (34000-34999) and the username are this spec's own.
 */
const UI = new Function(
  `${fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'ui-strings.js'), 'utf8')}; return UI;`
)();

const BOOK = '__e2e-fixture__';
const CHAPTER = '1';
const MODULE = 'm68664';
const SEG = `${MODULE}:para:c218-overlap-1`;
const OTHER = `${MODULE}:para:c218-overlap-2`;
const API = `/api/localization-editor/${BOOK}`;
const MODULE_PATH = `${API}/${CHAPTER}/${MODULE}`;
const FAITHFUL = 'Hitinn var 50 °F.';
const OLDER = `${FAITHFUL} Eldri texti.`;
const NEWER = `${FAITHFUL} Nýrri texti.`;

const RUN_ID = Date.now();
const PERSON = { id: 34000 + (RUN_ID % 1000), username: `e2e-locoverlap-${RUN_ID}` };

const cssId = (segmentId) => segmentId.replace(/[^a-zA-Z0-9-]/g, '_'); // edCssId()
/** @param {import('@playwright/test').Page} page */
const box = (page, segmentId = SEG) => page.locator(`#ta-${cssId(segmentId)}`);
const row = (page, segmentId = SEG) => page.locator(`#row-${cssId(segmentId)}`);
const indicator = (page, segmentId = SEG) => page.locator(`#ind-${cssId(segmentId)}`);
const statusText = (page) => page.locator('#save-status-text');

const segment = (segmentId) => ({
  segmentId,
  moduleId: MODULE,
  segmentType: 'para',
  en: 'The temperature was 50 °F.',
  faithful: FAITHFUL,
  localized: '',
  hasLocalized: false,
  hasFaithful: true,
});

/** A promise and the function that resolves it. */
function deferred() {
  /** @type {(v?: any) => void} */
  let resolve = () => {};
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
}

/**
 * Stub the unit's endpoints. A save is accepted at once unless the test called holdNext(), which makes the next one
 * wait: `arrived` resolves when it comes in, and answer(how) lets it go ('ok', 'network', or an HTTP status).
 * @param {import('@playwright/test').Page} page
 */
async function stubUnit(page) {
  /** @type {Array<{path: string, segments: Array<{segmentId: string, content: string, category?: string}>}>} */
  const sent = [];
  /** @type {Array<{segmentId: string, content: string}>} */
  const landed = [];
  /** @type {Array<{arrived: ReturnType<typeof deferred>, answer: ReturnType<typeof deferred>}>} */
  const holds = [];

  const answerSave = (name) => async (route) => {
    const body = route.request().postDataJSON();
    const segments = body.segments || [
      { segmentId: body.segmentId, content: body.content, category: body.category },
    ];
    sent.push({ path: name, segments });
    const hold = holds.shift();
    let how = 'ok';
    if (hold) {
      hold.arrived.resolve();
      how = await hold.answer.promise;
    }
    if (how === 'network') return route.abort('failed');
    if (how !== 'ok')
      return route.fulfill({ status: how, json: { error: 'stub', message: 'stub' } });
    segments.forEach((s) => landed.push({ segmentId: s.segmentId, content: s.content }));
    return route.fulfill({
      json: { success: true, savedSegments: segments.length, lastModified: 1 },
    });
  };

  await page.route(`**${API}/${CHAPTER}`, (route) =>
    route.fulfill({
      json: {
        modules: [
          {
            moduleId: MODULE,
            title: 'Stub module',
            section: '1.1',
            hasFaithful: true,
            hasLocalized: false,
          },
        ],
      },
    })
  );
  await page.route(`**${MODULE_PATH}`, (route) =>
    route.fulfill({
      json: {
        book: BOOK,
        chapter: 1,
        moduleId: MODULE,
        hasLocalized: false,
        lastModified: null,
        title: 'Stub module',
        segments: [segment(SEG), segment(OTHER)],
        equations: {},
        segmentCount: 2,
        faithfulCount: 2,
        localizedCount: 0,
      },
    })
  );
  await page.route(`**${MODULE_PATH}/history*`, (route) =>
    route.fulfill({ json: { history: [] } })
  );
  await page.route(`**${MODULE_PATH}/pending-edits`, (route) =>
    route.fulfill({ json: { enforceLocalizationReview: false, edits: [] } })
  );
  await page.route(`**${MODULE_PATH}/save`, answerSave('save'));
  await page.route(`**${MODULE_PATH}/save-all`, answerSave('save-all'));
  await page.route('**/c218-barrier', (route) => route.fulfill({ body: 'ok' }));

  return {
    sent,
    /** The texts of `segmentId`, in the order the stub accepted them. */
    landedTexts: (segmentId = SEG) =>
      landed.filter((l) => l.segmentId === segmentId).map((l) => l.content),
    /** The texts of `segmentId`, in the order they were sent. */
    sentTexts: (segmentId = SEG) =>
      sent
        .flatMap((r) => r.segments.filter((s) => s.segmentId === segmentId))
        .map((s) => s.content),
    holdNext() {
      const hold = { arrived: deferred(), answer: deferred() };
      holds.push(hold);
      return { arrived: hold.arrived.promise, answer: hold.answer.resolve };
    },
  };
}

/**
 * The page's autosave and draft timers run only when the test ticks them (window.__ticks.edAutoSave() and
 * .edSaveDraft()); every other timer runs as usual. Install before the page loads.
 * @param {import('@playwright/test').Page} page
 */
async function installTickers(page) {
  await page.addInitScript(() => {
    const realSetInterval = window.setInterval;
    const realClearInterval = window.clearInterval;
    /** @type {Map<number, Function>} */
    const live = new Map();
    let nextId = 1e9; // far above the browser's own timer ids
    // @ts-ignore - the page's own timers, wrapped for these two callbacks
    window.setInterval = function (fn, ms, ...rest) {
      if (typeof fn === 'function' && (fn.name === 'edAutoSave' || fn.name === 'edSaveDraft')) {
        const id = nextId++;
        live.set(id, fn);
        return id;
      }
      return realSetInterval.call(window, fn, ms, ...rest);
    };
    window.clearInterval = function (id) {
      if (typeof id === 'number' && live.delete(id)) return;
      realClearInterval.call(window, id);
    };
    // @ts-ignore - the test's handle; resolves how many timers of that name ticked
    window.__tick = (name) => {
      const due = [...live.values()].filter((fn) => fn.name === name);
      due.forEach((fn) => fn());
      return due.length;
    };
  });
}

// @ts-ignore - set by installTickers
const tick = (page, name) => page.evaluate((n) => window.__tick(n), name);

/** Open the stubbed unit. Returns the stub and every dialog the page showed (each is accepted). */
async function openUnit(page) {
  const server = await stubUnit(page);
  /** @type {string[]} */
  const dialogs = [];
  page.on('dialog', (d) => {
    dialogs.push(`${d.type()}:${d.message()}`);
    d.accept().catch(() => {});
  });
  await page.goto('/localization');
  await page.waitForLoadState('networkidle');
  await page.locator('#ed-book-select').selectOption(BOOK);
  const chapterSelect = page.locator('#ed-chapter-select');
  await expect
    .poll(() => chapterSelect.locator('option').count(), { timeout: 10000 })
    .toBeGreaterThan(1);
  await chapterSelect.selectOption(CHAPTER);
  await reopen(page);
  return { server, dialogs };
}

/** From the module list: open the unit, and wait for its rows. */
async function reopen(page) {
  await page.locator('#modules-list .module-item.clickable').click();
  await expect(row(page)).toBeVisible({ timeout: 10000 });
}

/** The three ways the page saves a segment. Each resolves once the page has acted on it. */
const SENDERS = {
  'its own button': (page) => row(page).locator('.btn-save-seg').click(),
  // dispatched, not clicked: the page disables the button while a bulk save runs, and click() would wait for that
  '"Vista allt"': (page) => page.locator('#btn-save-all').dispatchEvent('click'),
  'the autosave': async (page) => expect(await tick(page, 'edAutoSave')).toBe(1),
};

/**
 * Every request the page has sent by now has reached the stub, and every answer that did not have to wait has been
 * applied: a request sent after them has been answered. Pairs with each "nothing was sent".
 */
const settled = (page) => page.evaluate(() => fetch('/c218-barrier').then((r) => r.text()));

/** The text this tab's draft holds for `segmentId`, after one tick of the draft timer; null when it holds none. */
async function draftedText(page, segmentId = SEG) {
  expect(await tick(page, 'edSaveDraft')).toBe(1);
  return page.evaluate((id) => {
    const key = Object.keys(localStorage).find((k) => k.startsWith('loc-draft:'));
    const draft = key && JSON.parse(localStorage.getItem(key) || 'null');
    return (draft && draft.changes[id] && draft.changes[id].content) || null;
  }, segmentId);
}

test.beforeEach(async ({ page }) => {
  await loginAs(page, 'admin', PERSON.id, { username: PERSON.username, name: PERSON.username });
  await installTickers(page);
});

test.describe('an older text of a segment never lands after a newer one', () => {
  for (const [first, second, failure] of /** @type {Array<[string, string, number|string]>} */ ([
    ['its own button', 'its own button', 500],
    ['its own button', 'its own button', 'network'],
    ['its own button', '"Vista allt"', 500],
    ['its own button', 'the autosave', 500],
    ['"Vista allt"', 'its own button', 500],
    ['the autosave', 'its own button', 500],
  ])) {
    test(`saved by ${first} (fails: ${failure}), then by ${second}`, async ({ page }) => {
      const { server } = await openUnit(page);

      const older = server.holdNext();
      await box(page).fill(OLDER);
      await SENDERS[first](page);
      await older.arrived;

      // The older save fails, and the page asks who is signed in before it queues it; that answer waits.
      const asked = deferred();
      const answerAsk = deferred();
      await page.route('**/api/auth/me', async (route) => {
        asked.resolve();
        await answerAsk.promise;
        await route.fallback();
      });
      older.answer(failure);
      await asked.promise;

      await box(page).fill(NEWER);
      await SENDERS[second](page);
      await settled(page);
      answerAsk.resolve();
      // The older save was queued, and its replay lands. (An empty queue would not show it: it is empty before too.)
      await expect.poll(() => server.landedTexts(), { timeout: 15000 }).toContain(OLDER);

      // The newer text is still there to be saved, whatever became of the second sender's save.
      await expect(box(page)).toHaveValue(NEWER);
      await SENDERS['its own button'](page);
      await expect.poll(() => server.landedTexts().at(-1), { timeout: 5000 }).toBe(NEWER);

      expect(server.landedTexts()).toEqual([OLDER, NEWER]);
    });
  }
});

test.describe('while a save of a segment is on its way', () => {
  test('its button sends no second save, and sends again once the first is answered', async ({
    page,
  }) => {
    const { server } = await openUnit(page);
    const first = server.holdNext();
    await box(page).fill(OLDER);
    await SENDERS['its own button'](page);
    await first.arrived;

    await box(page).fill(NEWER);
    await SENDERS['its own button'](page);
    await settled(page);
    expect(server.sentTexts()).toEqual([OLDER]);

    first.answer('ok');
    await expect(indicator(page)).toHaveText(UI.save.changed);
    await SENDERS['its own button'](page);
    await expect(indicator(page)).toHaveText(UI.save.saved);
    expect(server.sentTexts()).toEqual([OLDER, NEWER]);
  });

  test('another segment can be saved', async ({ page }) => {
    const { server } = await openUnit(page);
    const first = server.holdNext();
    await box(page).fill(OLDER);
    await SENDERS['its own button'](page);
    await first.arrived;

    await box(page, OTHER).fill(NEWER);
    await row(page, OTHER).locator('.btn-save-seg').click();
    await expect(indicator(page, OTHER)).toHaveText(UI.save.saved);
    expect(server.landedTexts(OTHER)).toEqual([NEWER]);
    first.answer('ok');
    await expect(indicator(page)).toHaveText(UI.save.saved);
  });

  for (const sender of ['"Vista allt"', 'the autosave']) {
    test(`${sender} sends the other unsaved segments and leaves that one unsaved`, async ({
      page,
    }) => {
      const { server, dialogs } = await openUnit(page);
      const first = server.holdNext();
      await box(page).fill(OLDER);
      await SENDERS['its own button'](page);
      await first.arrived;

      await box(page).fill(NEWER);
      await box(page, OTHER).fill(NEWER);
      await SENDERS[sender](page);
      await expect.poll(() => server.landedTexts(OTHER)).toEqual([NEWER]);
      await settled(page);
      expect(server.sentTexts()).toEqual([OLDER]);
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
      expect(await draftedText(page)).toBe(NEWER);

      first.answer('ok');
      await expect(indicator(page)).toHaveText(UI.save.changed);
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
      expect(dialogs).toEqual([]);
    });

    test(`${sender} sends nothing, and says nothing, when that one is the only unsaved segment`, async ({
      page,
    }) => {
      const { server, dialogs } = await openUnit(page);
      const first = server.holdNext();
      await box(page).fill(OLDER);
      await SENDERS['its own button'](page);
      await first.arrived;

      await SENDERS[sender](page);
      await settled(page);
      expect(server.sent.length).toBe(1);
      expect(dialogs).toEqual([]);

      first.answer('ok');
      await expect(statusText(page)).toHaveText(UI.save.allSaved);
    });

    test(`its button sends nothing while ${sender} carries it, and sends again after`, async ({
      page,
    }) => {
      const { server } = await openUnit(page);
      const first = server.holdNext();
      await box(page).fill(OLDER);
      await SENDERS[sender](page);
      await first.arrived;

      await box(page).fill(NEWER);
      await SENDERS['its own button'](page);
      await settled(page);
      expect(server.sentTexts()).toEqual([OLDER]);

      first.answer('ok');
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
      await SENDERS['its own button'](page);
      await expect(statusText(page)).toHaveText(UI.save.allSaved);
      expect(server.sentTexts()).toEqual([OLDER, NEWER]);
    });
  }

  for (const [why, failure] of /** @type {Array<[string, number]>} */ ([
    ['refused (400)', 400],
    ['in conflict (409)', 409],
  ])) {
    test(`a save that is ${why} does not block the next one`, async ({ page }) => {
      const { server, dialogs } = await openUnit(page);
      const first = server.holdNext();
      await box(page).fill(OLDER);
      await SENDERS['its own button'](page);
      await first.arrived;
      first.answer(failure);
      await expect.poll(() => dialogs.length).toBeGreaterThan(0);
      await expect(box(page)).toHaveValue(OLDER, { timeout: 10000 }); // after a conflict: reloaded, its draft restored
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));

      await SENDERS['its own button'](page);
      await expect.poll(() => server.landedTexts()).toEqual([OLDER]);
    });
  }
});

test.describe('a save that lands leaves what was typed after it was sent unsaved', () => {
  for (const sender of Object.keys(SENDERS)) {
    test(`saved by ${sender}: newer text stays marked, counted and in the draft`, async ({
      page,
    }) => {
      const { server } = await openUnit(page);
      const first = server.holdNext();
      await box(page).fill(OLDER);
      await SENDERS[sender](page);
      await first.arrived;
      await box(page).fill(NEWER);
      first.answer('ok');
      await expect.poll(() => server.landedTexts()).toEqual([OLDER]);
      await settled(page);

      await expect(box(page)).toHaveValue(NEWER);
      await expect(row(page)).toHaveClass(/\bmodified\b/);
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
      expect(await draftedText(page)).toBe(NEWER);
    });

    test(`saved by ${sender}: the text put back as it was before is unsaved too`, async ({
      page,
    }) => {
      const { server } = await openUnit(page);
      const first = server.holdNext();
      await box(page).fill(OLDER);
      await SENDERS[sender](page);
      await first.arrived;
      await box(page).fill(FAITHFUL);
      first.answer('ok');
      await expect.poll(() => server.landedTexts()).toEqual([OLDER]);
      await settled(page);

      await expect(box(page)).toHaveValue(FAITHFUL);
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
      expect(await draftedText(page)).toBe(FAITHFUL);
    });

    test(`control: saved by ${sender}, with nothing typed since, the segment is saved and the draft is gone`, async ({
      page,
    }) => {
      const { server } = await openUnit(page);
      const first = server.holdNext();
      await box(page).fill(OLDER);
      expect(await draftedText(page)).toBe(OLDER);
      await SENDERS[sender](page);
      await first.arrived;
      first.answer('ok');

      await expect(statusText(page)).toHaveText(UI.save.allSaved);
      await expect(row(page)).toHaveClass(/\bsaved\b/);
      await expect(row(page)).not.toHaveClass(/\bmodified\b/);
      await expect(box(page)).toHaveValue(OLDER);
      expect(await draftedText(page)).toBeNull();
    });
  }

  test('a category picked after the save was sent goes with the next one', async ({ page }) => {
    const { server } = await openUnit(page);
    const first = server.holdNext();
    await box(page).fill(OLDER);
    await SENDERS['its own button'](page);
    await first.arrived;
    await page.locator(`#cat-${cssId(SEG)}`).selectOption('formatting');
    await box(page).fill(NEWER);
    first.answer('ok');
    await expect(indicator(page)).toHaveText(UI.save.changed);

    await SENDERS['its own button'](page);
    await expect(indicator(page)).toHaveText(UI.save.saved);
    expect(server.sent.at(-1)?.segments).toEqual([
      { segmentId: SEG, content: NEWER, category: 'formatting' },
    ]);
  });

  test('a row the filter drew again while the save was on its way is marked too', async ({
    page,
  }) => {
    const { server } = await openUnit(page);
    const first = server.holdNext();
    await box(page).fill(OLDER);
    await SENDERS['its own button'](page);
    await first.arrived;
    await page.locator('#filter-type').selectOption('modified');
    await expect(row(page, OTHER)).toHaveCount(0); // the filter has drawn the list again
    first.answer('ok');

    await expect(indicator(page)).toHaveText(UI.save.saved);
    await expect(row(page)).not.toHaveClass(/\bmodified\b/);
    await expect(statusText(page)).toHaveText(UI.save.allSaved);
  });
});

test.describe('a save whose unit was left before it was answered', () => {
  /** A save of the unit is on its way; the unit is left, and opened again as it was before that save. */
  async function leaveAndReopen(page) {
    const { server } = await openUnit(page);
    const first = server.holdNext();
    await box(page).fill(OLDER);
    await SENDERS['its own button'](page);
    await first.arrived;
    await page.locator('#btn-back').click(); // the question about unsaved text is accepted
    await page.locator('#ed-chapter-select').dispatchEvent('change'); // lists the units again
    await reopen(page);
    return { server, first };
  }

  test('changes nothing in the unit opened since', async ({ page }) => {
    const { server, first } = await leaveAndReopen(page);
    first.answer('ok');
    await expect.poll(() => server.landedTexts()).toEqual([OLDER]);
    await settled(page);

    await expect(box(page)).toHaveValue(FAITHFUL);
    await expect(statusText(page)).toHaveText(UI.save.allSaved);
    await expect(row(page)).toHaveClass('segment-row');
    expect(await draftedText(page)).toBeNull();
  });

  test('still holds back a newer save of the same segment until it is answered', async ({
    page,
  }) => {
    const { server, first } = await leaveAndReopen(page);
    await box(page).fill(NEWER);
    await SENDERS['its own button'](page);
    await settled(page);
    expect(server.sentTexts()).toEqual([OLDER]);

    first.answer('ok');
    await expect.poll(() => server.landedTexts()).toEqual([OLDER]);
    await settled(page);
    await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
    await SENDERS['its own button'](page);
    await expect.poll(() => server.landedTexts()).toEqual([OLDER, NEWER]);
  });

  test('leaves the draft a conflict reload promised to keep, when it lands during that reload', async ({
    page,
  }) => {
    const { server } = await openUnit(page);
    const first = server.holdNext();
    await box(page).fill(OLDER);
    await SENDERS['its own button'](page);
    await first.arrived;

    const unitAsked = deferred();
    const unitAnswer = deferred();
    await page.route(`**${MODULE_PATH}`, async (route) => {
      unitAsked.resolve();
      await unitAnswer.promise;
      await route.fallback();
    });
    const conflict = server.holdNext();
    await box(page, OTHER).fill(NEWER);
    await row(page, OTHER).locator('.btn-save-seg').click();
    await conflict.arrived;
    conflict.answer(409); // the question is accepted: the unit is loaded again, and the unsaved text is kept
    await unitAsked.promise;

    first.answer('ok');
    await expect.poll(() => server.landedTexts()).toEqual([OLDER]);
    await settled(page);
    // The rows on the page now hold the text too, so wait until the reload has replaced them.
    await row(page, OTHER).evaluate((r) => r.setAttribute('data-before-reload', ''));
    unitAnswer.resolve();
    await expect(page.locator('[data-before-reload]')).toHaveCount(0, { timeout: 10000 });
    await expect(box(page, OTHER)).toHaveValue(NEWER);
  });
});
