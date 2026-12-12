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
 * segment that landed during that wait was followed by the replay of the older one. Where the server had no file time
 * to refuse that replay by (a unit not localized yet, or the review tier on), it put the older text back. Three senders
 * save a segment: its own button, "Vista allt" and the 60 s autosave. Each pair that can overlap is tested here
 * ("Vista allt" and the autosave already exclude each other).
 *
 * A press that is not sent must not cost the text it was meant for. So what the server holds, as far as the page
 * knows, decides what is unsaved: text typed after a save was sent, text put back while the save's outcome is unknown,
 * and text a late replay was written over are all marked, counted, kept in the draft, and sent by the next save. And
 * the page learns the file time of every save of its own that lands, so that its next save is not refused as another
 * person's change.
 *
 * The unit's endpoints are STUBBED with page.route, as localization-drafts-per-person.spec.js does. The stub keeps what
 * the server would hold: per unit the file's texts and its time, and it refuses a save as the routes do (409 when the
 * save's `lastModified` is more than 1 ms off the file's; not asked when either is missing). `landed` lists each
 * segment's text in the order it was written, `sent` every request.
 *
 * The person ids (34000-34999) and the username are this spec's own.
 */
const UI = new Function(
  `${fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'ui-strings.js'), 'utf8')}; return UI;`
)();

const BOOK = '__e2e-fixture__';
const CHAPTER = '1';
const MODULE = 'm68664';
const MODULE_2 = 'm68667';
const SEG = `${MODULE}:para:c218-overlap-1`;
const OTHER = `${MODULE}:para:c218-overlap-2`;
const SEG_2 = `${MODULE_2}:para:c218-overlap-1`;
const UNITS = { [MODULE]: [SEG, OTHER], [MODULE_2]: [SEG_2] };
const API = `/api/localization-editor/${BOOK}`;
const MODULE_PATH = `${API}/${CHAPTER}/${MODULE}`;
const FAITHFUL = 'Hitinn var 50 °F.';
const SAVED = `${FAITHFUL} Vistaður texti.`; // a localized unit's text as the spec opens it
const OLDER = `${FAITHFUL} Eldri texti.`;
const NEWER = `${FAITHFUL} Nýrri texti.`;
const COLLEAGUES = `${FAITHFUL} Texti annars.`;
const CONFLICT =
  'Einingin hefur verið breytt af öðrum notanda. Endurhlaðið til að sjá nýjustu útgáfu.';

const RUN_ID = Date.now();
const PERSON = { id: 34000 + (RUN_ID % 1000), username: `e2e-locoverlap-${RUN_ID}` };

const cssId = (segmentId) => segmentId.replace(/[^a-zA-Z0-9-]/g, '_'); // edCssId()
/** @param {import('@playwright/test').Page} page */
const box = (page, segmentId = SEG) => page.locator(`#ta-${cssId(segmentId)}`);
const row = (page, segmentId = SEG) => page.locator(`#row-${cssId(segmentId)}`);
const indicator = (page, segmentId = SEG) => page.locator(`#ind-${cssId(segmentId)}`);
const picker = (page, segmentId = SEG) => page.locator(`#cat-${cssId(segmentId)}`);
const statusText = (page) => page.locator('#save-status-text');

/** A promise and the function that resolves it. */
function deferred() {
  /** @type {(v?: any) => void} */
  let resolve = () => {};
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
}

/**
 * Stub the endpoints of two units. A save is acted on at once unless the test called holdNext(), which makes the next
 * one wait: `arrived` resolves when it comes in, and answer(how) lets it go. 'ok' means "as the server would": written
 * at that moment, or refused if the file has changed meanwhile. 'network' and an HTTP status write nothing.
 * @param {import('@playwright/test').Page} page
 * @param {{localized?: boolean, review?: boolean}} [options] localized: the units have a localized file already, each
 *   segment with the text SAVED. review: the book's review tier is on, so a save is held for a head editor.
 */
async function stubUnits(page, { localized = false, review = false } = {}) {
  /** @type {Array<{path: string, moduleId: string, segments: Array<{segmentId: string, content: string, category?: string}>}>} */
  const sent = [];
  /** @type {Array<{segmentId: string, content: string}>} */
  const landed = [];
  /** @type {Array<{arrived: ReturnType<typeof deferred>, answer: ReturnType<typeof deferred>, reply: ReturnType<typeof deferred>}>} */
  const holds = [];
  /** The review tier's open edits, by segment. @type {Record<string, {content: string, category: string|null}>} */
  const held = {};
  /** @type {Record<string, {time: number|null, texts: Record<string, string>}>} */
  const files = {};
  for (const [moduleId, ids] of Object.entries(UNITS)) {
    files[moduleId] = {
      time: localized ? 1000 : null,
      texts: localized ? Object.fromEntries(ids.map((id) => [id, SAVED])) : {},
    };
  }

  /** Write a unit's file: the whole unit, as the server does. A new file time is far more than the 1 ms tolerance on. */
  function write(moduleId, segments) {
    const file = files[moduleId];
    for (const id of UNITS[moduleId]) file.texts[id] = file.texts[id] ?? FAITHFUL;
    segments.forEach((s) => {
      file.texts[s.segmentId] = s.content;
      landed.push({ segmentId: s.segmentId, content: s.content });
    });
    file.time = (file.time ?? 0) + 1000;
  }

  /** What the server answers to a save it receives: routes/localization-editor.js, /save and /save-all. */
  function act(path, moduleId, body, segments) {
    const file = files[moduleId];
    if (
      body.lastModified != null &&
      file.time != null &&
      Math.abs(file.time - body.lastModified) > 1
    ) {
      return { status: 409, json: { error: 'conflict', message: CONFLICT } };
    }
    if (review) {
      const submitted = segments.filter(
        (s) => path === 'save' || s.content !== (file.texts[s.segmentId] ?? FAITHFUL)
      );
      submitted.forEach((s) => {
        held[s.segmentId] = { content: s.content, category: s.category || null };
        landed.push({ segmentId: s.segmentId, content: s.content });
      });
      return { json: { success: true, pending: true, submittedSegments: submitted.length } };
    }
    write(moduleId, segments);
    return { json: { success: true, savedSegments: segments.length, lastModified: file.time } };
  }

  const unitOf = (route) => new URL(route.request().url()).pathname.split('/')[5];
  const answerSave = (name) => async (route) => {
    const body = route.request().postDataJSON();
    const segments = body.segments || [
      { segmentId: body.segmentId, content: body.content, category: body.category },
    ];
    sent.push({ path: name, moduleId: unitOf(route), segments });
    const hold = holds.shift();
    let how = 'ok';
    if (hold) {
      hold.arrived.resolve();
      how = await hold.answer.promise;
    }
    if (how === 'network') return route.abort('failed');
    if (how !== 'ok')
      return route.fulfill({ status: how, json: { error: 'stub', message: 'stub' } });
    const reply = act(name, unitOf(route), body, segments);
    if (hold) await hold.reply.promise;
    return route.fulfill(reply);
  };

  await page.route(`**${API}/${CHAPTER}`, (route) =>
    route.fulfill({
      json: {
        modules: Object.keys(UNITS).map((moduleId) => ({
          moduleId,
          title: `Stub ${moduleId}`,
          section: '1.1',
          hasFaithful: true,
          hasLocalized: files[moduleId].time != null,
        })),
      },
    })
  );
  await page.route(`**${API}/${CHAPTER}/*`, (route) => {
    const moduleId = unitOf(route);
    const file = files[moduleId];
    const segments = UNITS[moduleId].map((segmentId) => ({
      segmentId,
      moduleId,
      segmentType: 'para',
      en: 'The temperature was 50 °F.',
      faithful: FAITHFUL,
      localized: file.texts[segmentId] ?? '',
      hasLocalized: file.texts[segmentId] !== undefined,
      hasFaithful: true,
    }));
    return route.fulfill({
      json: {
        book: BOOK,
        chapter: 1,
        moduleId,
        hasLocalized: file.time != null,
        lastModified: file.time,
        title: `Stub ${moduleId}`,
        segments,
        equations: {},
        segmentCount: segments.length,
        faithfulCount: segments.length,
        localizedCount: segments.filter((s) => s.hasLocalized).length,
      },
    });
  });
  await page.route(`**${API}/${CHAPTER}/*/history*`, (route) =>
    route.fulfill({ json: { history: [] } })
  );
  await page.route(`**${API}/${CHAPTER}/*/pending-edits`, (route) =>
    route.fulfill({ json: { enforceLocalizationReview: review, edits: [] } })
  );
  await page.route(`**${API}/${CHAPTER}/*/save`, answerSave('save'));
  await page.route(`**${API}/${CHAPTER}/*/save-all`, answerSave('save-all'));
  await page.route('**/c218-barrier', (route) => route.fulfill({ body: 'ok' }));

  return {
    sent,
    held,
    /** The texts of `segmentId`, in the order they were written (or, with review on, held). */
    landedTexts: (segmentId = SEG) =>
      landed.filter((l) => l.segmentId === segmentId).map((l) => l.content),
    /** The texts of `segmentId`, in the order they were sent. */
    sentTexts: (segmentId = SEG) =>
      sent
        .flatMap((r) => r.segments.filter((s) => s.segmentId === segmentId))
        .map((s) => s.content),
    /** Someone else saves `segmentId` in their own browser. */
    colleagueSaves(segmentId, moduleId = MODULE) {
      write(moduleId, [{ segmentId, content: COLLEAGUES }]);
    },
    /** With `replyLater`, 'ok' acts on the save at once, and its answer waits for reply(). */
    holdNext({ replyLater = false } = {}) {
      const hold = { arrived: deferred(), answer: deferred(), reply: deferred() };
      if (!replyLater) hold.reply.resolve();
      holds.push(hold);
      return {
        arrived: hold.arrived.promise,
        answer: hold.answer.resolve,
        reply: hold.reply.resolve,
      };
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

/**
 * Open the first stubbed unit. Returns the stub, every dialog the page showed, and questions(): the dialogs that asked
 * something (a failed save's alert is not one). Each dialog is accepted unless `answers.accept` is set to false.
 * @param {import('@playwright/test').Page} page
 * @param {{localized?: boolean, review?: boolean}} [options] - see stubUnits
 */
async function openUnit(page, options) {
  const server = await stubUnits(page, options);
  /** @type {string[]} */
  const dialogs = [];
  const answers = { accept: true };
  page.on('dialog', (d) => {
    dialogs.push(`${d.type()}:${d.message()}`);
    (answers.accept || d.type() === 'alert' ? d.accept() : d.dismiss()).catch(() => {});
  });
  await page.goto('/localization');
  await page.waitForLoadState('networkidle');
  await page.locator('#ed-book-select').selectOption(BOOK);
  const chapterSelect = page.locator('#ed-chapter-select');
  await expect
    .poll(() => chapterSelect.locator('option').count(), { timeout: 10000 })
    .toBeGreaterThan(1);
  await chapterSelect.selectOption(CHAPTER);
  await openFromList(page);
  return { server, dialogs, answers, questions: () => dialogs.filter((d) => !/^alert:/.test(d)) };
}

/** From the module list: open a unit, and wait for its rows. */
async function openFromList(page, moduleId = MODULE) {
  await page.locator('#modules-list .module-item.clickable', { hasText: moduleId }).click();
  await expect(row(page, UNITS[moduleId][0])).toBeVisible({ timeout: 10000 });
}

/** "Til baka" (a question about unsaved text is accepted), then open a unit from the list. */
async function leaveAndOpen(page, moduleId = MODULE) {
  await page.locator('#btn-back').click();
  await page.locator('#ed-chapter-select').dispatchEvent('change'); // lists the units again
  await openFromList(page, moduleId);
}

/** The three ways the page saves a segment. Each resolves once the page has acted on it. */
const SENDERS = {
  'its own button': (page, segmentId = SEG) =>
    row(page, segmentId).locator('.btn-save-seg').click(),
  // dispatched, not clicked: the page disables the button while a bulk save runs, and click() would wait for that
  '"Vista allt"': (page) => page.locator('#btn-save-all').dispatchEvent('click'),
  'the autosave': async (page) => expect(await tick(page, 'edAutoSave')).toBe(1),
};

/**
 * Every request the page has sent by now has reached the stub, and every answer that did not have to wait has been
 * applied: a request sent after them has been answered. Pairs with each "nothing was sent".
 */
const settled = (page) => page.evaluate(() => fetch('/c218-barrier').then((r) => r.text()));

/** The stub has written (or held) `texts` for `segmentId`, in that order, and the page has had the answer. */
async function landedAndAnswered(page, server, texts, segmentId = SEG) {
  await expect.poll(() => server.landedTexts(segmentId), { timeout: 15000 }).toEqual(texts);
  await settled(page);
}

/** A queued save's replay has landed, and the page has had its answer: the queue's own message shows just before. */
async function replayLanded(page) {
  await expect(page.locator('#toast-container .toast-success')).toBeVisible({ timeout: 15000 });
  await settled(page);
}

/** The text this tab's stored draft holds for `segmentId` at this moment; null when it holds none. */
const storedDraft = (page, segmentId = SEG) =>
  page.evaluate((id) => {
    const key = Object.keys(localStorage).find((k) => k.startsWith('loc-draft:'));
    const draft = key && JSON.parse(localStorage.getItem(key) || 'null');
    return (draft && draft.changes[id] && draft.changes[id].content) || null;
  }, segmentId);

/** The same after one tick of the draft timer, which writes the page's unsaved changes as they are now. */
async function draftedText(page, segmentId = SEG) {
  expect(await tick(page, 'edSaveDraft')).toBe(1);
  return storedDraft(page, segmentId);
}

test.beforeEach(async ({ page }) => {
  await loginAs(page, 'admin', PERSON.id, { username: PERSON.username, name: PERSON.username });
  await installTickers(page);
});

test.describe('an older text of a segment never lands after a newer one', () => {
  const PAIRS = /** @type {Array<[string, string, number|string]>} */ ([
    ['its own button', 'its own button', 500],
    ['its own button', 'its own button', 'network'],
    ['its own button', '"Vista allt"', 500],
    ['its own button', 'the autosave', 500],
    ['"Vista allt"', 'its own button', 500],
    ['the autosave', 'its own button', 500],
  ]);
  for (const localized of [false, true]) {
    for (const [first, second, failure] of PAIRS) {
      const unit = localized ? 'a localized unit' : 'a unit not localized yet';
      test(`${unit}: saved by ${first} (fails: ${failure}), then by ${second}`, async ({
        page,
      }) => {
        const { server, questions } = await openUnit(page, { localized });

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
        await replayLanded(page);

        // The newer text is still there to be saved, whatever became of the second sender's save.
        await expect(box(page)).toHaveValue(NEWER);
        await SENDERS['its own button'](page);
        await expect.poll(() => server.landedTexts().at(-1), { timeout: 5000 }).toBe(NEWER);

        expect(server.landedTexts()).toEqual([OLDER, NEWER]);
        expect(questions()).toEqual([]); // the page's own replay is no other person's change
      });
    }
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
    await landedAndAnswered(page, server, [OLDER]);
    await SENDERS['its own button'](page);
    await expect(indicator(page)).toHaveText(UI.save.saved);
    expect(server.sentTexts()).toEqual([OLDER, NEWER]);
  });

  for (const [how, after] of /** @type {Array<[string|number, string]>} */ ([
    ['ok', 'lands'],
    [500, 'fails'],
  ])) {
    test(`a press that is held back says the segment is being saved, until that save ${after}`, async ({
      page,
    }) => {
      const { server } = await openUnit(page);
      const first = server.holdNext();
      await box(page).fill(OLDER);
      await SENDERS['the autosave'](page);
      await first.arrived;
      await box(page).fill(NEWER);
      await expect(indicator(page)).toHaveText(UI.save.changed);

      await SENDERS['its own button'](page);
      await expect(indicator(page)).toHaveText(UI.save.saving);
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));

      first.answer(how);
      await expect(indicator(page)).toHaveText(UI.save.changed);
      await expect(indicator(page)).toHaveClass('save-indicator');
      expect(server.sentTexts()).toEqual([OLDER]);
    });
  }

  test('another segment can be saved', async ({ page }) => {
    const { server } = await openUnit(page);
    const first = server.holdNext();
    await box(page).fill(OLDER);
    await SENDERS['its own button'](page);
    await first.arrived;

    await box(page, OTHER).fill(NEWER);
    await SENDERS['its own button'](page, OTHER);
    await expect(indicator(page, OTHER)).toHaveText(UI.save.saved);
    expect(server.landedTexts(OTHER)).toEqual([NEWER]);
    first.answer('ok');
    await expect(indicator(page)).toHaveText(UI.save.saved);
  });

  test('answers that come out of order leave the page with the newest file time', async ({
    page,
  }) => {
    const { server, questions } = await openUnit(page);
    const first = server.holdNext({ replyLater: true });
    await box(page).fill(OLDER);
    await SENDERS['its own button'](page);
    await first.arrived;
    first.answer('ok'); // written, not answered yet
    await expect.poll(() => server.landedTexts()).toEqual([OLDER]);
    await box(page, OTHER).fill(OLDER);
    await SENDERS['its own button'](page, OTHER);
    await landedAndAnswered(page, server, [OLDER], OTHER);
    first.reply();
    await expect(statusText(page)).toHaveText(UI.save.allSaved);

    await box(page, OTHER).fill(NEWER);
    await SENDERS['its own button'](page, OTHER);
    await expect.poll(() => server.landedTexts(OTHER)).toEqual([OLDER, NEWER]);
    expect(questions()).toEqual([]);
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
      await landedAndAnswered(page, server, [NEWER], OTHER);
      expect(server.sentTexts()).toEqual([OLDER]);
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
      expect(await storedDraft(page)).toBe(NEWER);

      first.answer('ok');
      await landedAndAnswered(page, server, [OLDER]);
      await expect(box(page)).toHaveValue(NEWER);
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
      await landedAndAnswered(page, server, [OLDER]);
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
      expect(await draftedText(page)).toBe(NEWER);
      first.answer('ok');
      await landedAndAnswered(page, server, [OLDER]);

      expect(await storedDraft(page)).toBe(NEWER); // the landing itself kept it: no tick since
      await expect(box(page)).toHaveValue(NEWER);
      await expect(row(page)).toHaveClass(/\bmodified\b/);
      await expect(indicator(page)).not.toHaveClass(/\bsaved\b/);
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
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
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1)); // before the answer already
      first.answer('ok');
      await landedAndAnswered(page, server, [OLDER]);

      expect(await storedDraft(page)).toBe(FAITHFUL);
      await expect(box(page)).toHaveValue(FAITHFUL);
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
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
      await landedAndAnswered(page, server, [OLDER]);

      expect(await storedDraft(page)).toBeNull();
      await expect(statusText(page)).toHaveText(UI.save.allSaved);
      await expect(row(page)).toHaveClass(/\bsaved\b/);
      await expect(row(page)).not.toHaveClass(/\bmodified\b/);
      await expect(box(page)).toHaveValue(OLDER);
    });

    test(`saved by ${sender}: newer text in a row the filter hides is kept`, async ({ page }) => {
      const { server } = await openUnit(page);
      const first = server.holdNext();
      await box(page).fill(OLDER);
      await SENDERS[sender](page);
      await first.arrived;
      await box(page).fill(NEWER);
      await page.locator('#filter-type').selectOption('title');
      await expect(row(page)).toHaveCount(0);
      first.answer('ok');
      await landedAndAnswered(page, server, [OLDER]);

      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
      await page.locator('#filter-type').selectOption('all');
      await expect(box(page)).toHaveValue(NEWER);
      await expect(row(page)).toHaveClass(/\bmodified\b/);
    });
  }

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

  test('a text that begins with a line break is saved, not marked again, when a filter has drawn its row', async ({
    page,
  }) => {
    const { server } = await openUnit(page);
    await box(page).fill(`\n${OLDER}`);
    await page.locator('#filter-type').selectOption('modified');
    await expect(row(page, OTHER)).toHaveCount(0);
    await expect(box(page)).toHaveValue(`\n${OLDER}`);
    await SENDERS['the autosave'](page);
    await landedAndAnswered(page, server, [`\n${OLDER}`]);
    await expect(statusText(page)).toHaveText(UI.save.allSaved);
  });
});

test.describe('the category a save carries', () => {
  test('one picked after the save was sent goes with the next one', async ({ page }) => {
    const { server } = await openUnit(page);
    const first = server.holdNext();
    await box(page).fill(OLDER);
    await SENDERS['its own button'](page);
    await first.arrived;
    await picker(page).selectOption('formatting');
    first.answer('ok');
    await landedAndAnswered(page, server, [OLDER]);
    await expect(picker(page)).toHaveValue('formatting');

    await box(page).fill(NEWER);
    await SENDERS['its own button'](page);
    await expect(indicator(page)).toHaveText(UI.save.saved);
    expect(server.sent.at(-1)?.segments).toEqual([
      { segmentId: SEG, content: NEWER, category: 'formatting' },
    ]);
  });

  for (const sender of Object.keys(SENDERS)) {
    test(`review on, saved by ${sender}: one picked after it was sent is unsaved until the next save takes it`, async ({
      page,
    }) => {
      const { server } = await openUnit(page, { localized: true, review: true });
      const first = server.holdNext();
      await box(page).fill(OLDER);
      await SENDERS[sender](page);
      await first.arrived;
      await picker(page).selectOption('formatting');
      first.answer('ok');
      await landedAndAnswered(page, server, [OLDER]);
      expect(server.held[SEG].category).toBeNull();
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));

      await SENDERS['the autosave'](page);
      await expect.poll(() => server.held[SEG].category).toBe('formatting');
      await expect(statusText(page)).toHaveText(UI.save.allSaved);
    });

    test(`review on, saved by ${sender}: the row shows no category as saved, for none is yet`, async ({
      page,
    }) => {
      const { server } = await openUnit(page, { localized: true, review: true });
      await box(page).fill(OLDER);
      await picker(page).selectOption('formatting');
      await SENDERS[sender](page);
      await landedAndAnswered(page, server, [OLDER]);
      await expect(statusText(page)).toHaveText(UI.save.allSaved);
      await expect(row(page).locator('.seg-category-badge')).toHaveCount(0);

      // The picker still shows it, so the next save of the segment carries it: without it, the held edit would lose it.
      await box(page).fill(NEWER);
      await SENDERS['its own button'](page);
      await landedAndAnswered(page, server, [OLDER, NEWER]);
      expect(server.held[SEG]).toEqual({ content: NEWER, category: 'formatting' });
    });

    test(`control: review off, saved by ${sender}: the row shows the category`, async ({
      page,
    }) => {
      const { server } = await openUnit(page, { localized: true });
      await box(page).fill(OLDER);
      await picker(page).selectOption('formatting');
      await SENDERS[sender](page);
      await landedAndAnswered(page, server, [OLDER]);
      await expect(row(page).locator('.seg-category-badge')).toHaveCount(1);
    });
  }
});

test.describe('a save that failed may still land, from the retry queue', () => {
  for (const sender of Object.keys(SENDERS)) {
    test(`saved by ${sender}: the saved text put back meanwhile stays unsaved, and the next save sends it`, async ({
      page,
    }) => {
      const { server, questions } = await openUnit(page, { localized: true });
      const first = server.holdNext();
      await box(page).fill(OLDER);
      await SENDERS[sender](page);
      await first.arrived;
      await box(page).fill(SAVED);
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
      await SENDERS['its own button'](page); // held back
      await settled(page);
      expect(server.sentTexts()).toEqual([OLDER]);

      first.answer(500);
      await replayLanded(page);
      expect(server.landedTexts()).toEqual([OLDER]);
      await expect(box(page)).toHaveValue(SAVED);
      await expect(row(page)).toHaveClass(/\bmodified\b/);
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));

      await SENDERS['the autosave'](page);
      await landedAndAnswered(page, server, [OLDER, SAVED]);
      await expect(statusText(page)).toHaveText(UI.save.allSaved);
      expect(questions()).toEqual([]);
    });

    test(`saved by ${sender}: the saved text put back after the failure stays unsaved too`, async ({
      page,
    }) => {
      const { server } = await openUnit(page, { localized: true });
      const first = server.holdNext();
      const replay = server.holdNext();
      await box(page).fill(OLDER);
      await SENDERS[sender](page);
      await first.arrived;
      first.answer(500);
      await replay.arrived;
      await box(page).fill(SAVED);
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
      replay.answer('ok');
      await replayLanded(page);
      await expect(box(page)).toHaveValue(SAVED);
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
    });

    test(`saved by ${sender}: with nothing typed since, the replay that lands saves it`, async ({
      page,
    }) => {
      const { server, questions } = await openUnit(page, { localized: true });
      const first = server.holdNext();
      await box(page).fill(OLDER);
      expect(await draftedText(page)).toBe(OLDER);
      await SENDERS[sender](page);
      await first.arrived;
      first.answer(500);
      await replayLanded(page);

      await expect(statusText(page)).toHaveText(UI.save.allSaved);
      await expect(row(page)).toHaveClass('segment-row saved');
      await expect(indicator(page)).toHaveText(UI.save.saved);
      await expect(page.locator('#global-save-indicator')).toHaveText('');
      expect(await storedDraft(page)).toBeNull();

      // And the page has the file time of that save: the next one is not refused as another person's.
      await box(page, OTHER).fill(NEWER);
      await SENDERS['its own button'](page, OTHER);
      await landedAndAnswered(page, server, [NEWER], OTHER);
      expect(questions()).toEqual([]);
    });
  }

  for (const sender of Object.keys(SENDERS)) {
    test(`control: saved by ${sender} and refused, it cannot land: the saved text put back is saved`, async ({
      page,
    }) => {
      const { server } = await openUnit(page, { localized: true });
      const first = server.holdNext();
      await box(page).fill(OLDER);
      await SENDERS[sender](page);
      await first.arrived;
      first.answer(400);
      await settled(page);
      await settled(page);
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
      await box(page).fill(SAVED);
      await expect(statusText(page)).toHaveText(UI.save.allSaved);
    });

    test(`review on, saved by ${sender}: a replay is held like the save, and a category picked since is unsaved`, async ({
      page,
    }) => {
      const { server } = await openUnit(page, { localized: true, review: true });
      const first = server.holdNext();
      const replay = server.holdNext();
      await box(page).fill(OLDER);
      await picker(page).selectOption('formatting');
      await SENDERS[sender](page);
      await first.arrived;
      first.answer(500);
      await replay.arrived;
      await picker(page).selectOption('unit-conversion');
      replay.answer('ok');
      await replayLanded(page);

      expect(server.held[SEG].category).toBe('formatting');
      await expect(row(page).locator('.seg-category-badge')).toHaveCount(0);
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
      await SENDERS['the autosave'](page);
      await expect.poll(() => server.held[SEG].category).toBe('unit-conversion');
    });
  }

  test('a real change by someone else is still a conflict after a replay has landed', async ({
    page,
  }) => {
    const { server, questions } = await openUnit(page, { localized: true });
    const first = server.holdNext();
    await box(page).fill(OLDER);
    await SENDERS['its own button'](page);
    await first.arrived;
    first.answer(500);
    await replayLanded(page);

    server.colleagueSaves(OTHER);
    await box(page).fill(NEWER);
    await SENDERS['its own button'](page);
    await expect.poll(() => questions()[0]).toContain('breytt af öðrum notanda');
    expect(server.landedTexts()).toEqual([OLDER]);
  });

  test('a replay written over a newer text marks that text unsaved, and the next save puts it back', async ({
    page,
  }) => {
    // Without a file time (a unit not localized yet) the server refuses no replay, and a newer save sent by another
    // button does not take the older one out of the queue. The row is hidden: its text is what the page last saved.
    const { server } = await openUnit(page);
    const first = server.holdNext();
    await box(page).fill(OLDER);
    await SENDERS['the autosave'](page);
    await first.arrived;
    const replay = server.holdNext();
    first.answer(500);
    await replay.arrived;
    await box(page).fill(NEWER);
    await SENDERS['its own button'](page);
    await landedAndAnswered(page, server, [NEWER]);
    await expect(statusText(page)).toHaveText(UI.save.allSaved);
    await page.locator('#filter-type').selectOption('title');
    await expect(row(page)).toHaveCount(0);

    replay.answer('ok');
    await replayLanded(page);
    expect(server.landedTexts()).toEqual([NEWER, OLDER]);
    await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
    await SENDERS['the autosave'](page);
    await landedAndAnswered(page, server, [NEWER, OLDER, NEWER]);
  });

  for (const moduleId of [MODULE, MODULE_2]) {
    const which = moduleId === MODULE ? 'the unit opened again' : 'another unit opened';
    test(`a replay that lands with ${which} since changes no row there, and the next save there is not refused`, async ({
      page,
    }) => {
      const { server, dialogs, questions } = await openUnit(page, { localized: true });
      const segmentId = UNITS[moduleId][0];
      const first = server.holdNext();
      const replay = server.holdNext();
      await box(page).fill(OLDER);
      await SENDERS['its own button'](page);
      await first.arrived;
      first.answer(500);
      await replay.arrived;
      await leaveAndOpen(page, moduleId);
      dialogs.length = 0;
      replay.answer('ok');
      await replayLanded(page);

      await expect(box(page, segmentId)).toHaveValue(SAVED);
      await expect(row(page, segmentId)).toHaveClass('segment-row saved');
      await expect(statusText(page)).toHaveText(UI.save.allSaved);
      await box(page, segmentId).fill(NEWER);
      await SENDERS['its own button'](page, segmentId);
      await expect.poll(() => server.landedTexts(segmentId).at(-1)).toBe(NEWER);
      expect(questions()).toEqual([]);
    });
  }
});

test.describe('a save whose unit was left before it was answered', () => {
  /** A save of the unit is on its way; the unit is left, and opened again as it was before that save. */
  async function leaveAndReopen(page, sender, options) {
    const opened = await openUnit(page, options);
    const first = opened.server.holdNext();
    await box(page).fill(OLDER);
    await SENDERS[sender](page);
    await first.arrived;
    await leaveAndOpen(page);
    opened.dialogs.length = 0;
    return { ...opened, first };
  }

  for (const sender of Object.keys(SENDERS)) {
    test(`saved by ${sender}: changes nothing in the unit opened since`, async ({ page }) => {
      const { server, first } = await leaveAndReopen(page, sender);
      await box(page).fill(NEWER);
      await box(page).fill(FAITHFUL); // as the unit was opened: nothing to save
      await expect(statusText(page)).toHaveText(UI.save.allSaved);
      await box(page, OTHER).fill(NEWER);
      first.answer('ok');
      await landedAndAnswered(page, server, [OLDER]);

      await expect(box(page)).toHaveValue(FAITHFUL);
      await expect(row(page)).toHaveClass('segment-row');
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
      await expect(page.locator('#global-save-indicator')).toHaveText('');
      expect(await draftedText(page)).toBeNull();
      expect(await draftedText(page, OTHER)).toBe(NEWER);
    });

    test(`saved by ${sender}: still holds back a newer save of the same segment until it is answered`, async ({
      page,
    }) => {
      const { server, first, questions } = await leaveAndReopen(page, sender, { localized: true });
      await box(page).fill(NEWER);
      await SENDERS['its own button'](page);
      await settled(page);
      expect(server.sentTexts()).toEqual([OLDER]);

      first.answer('ok');
      await landedAndAnswered(page, server, [OLDER]);
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
      await expect(indicator(page)).toHaveText(UI.save.changed);
      await SENDERS['its own button'](page);
      await expect.poll(() => server.landedTexts()).toEqual([OLDER, NEWER]);
      expect(questions()).toEqual([]); // the unit was opened before that save was written: its time is the page's own
    });

    test(`saved by ${sender}: the unit opened again still sees what a colleague saves after it`, async ({
      page,
    }) => {
      const { server, first, questions } = await leaveAndReopen(page, sender);
      first.answer('ok');
      await landedAndAnswered(page, server, [OLDER]);
      server.colleagueSaves(SEG);
      await box(page).fill(NEWER);
      await SENDERS['its own button'](page);
      await expect.poll(() => questions()[0]).toContain('breytt af öðrum notanda');
      expect(server.landedTexts()).toEqual([OLDER, COLLEAGUES]);
    });

    test(`saved by ${sender}: the answer does not give its file time to another unit`, async ({
      page,
    }) => {
      const { server, questions, dialogs } = await openUnit(page, { localized: true });
      const first = server.holdNext();
      await box(page).fill(OLDER);
      await SENDERS[sender](page);
      await first.arrived;
      await leaveAndOpen(page, MODULE_2);
      dialogs.length = 0;
      first.answer('ok');
      await landedAndAnswered(page, server, [OLDER]);
      await box(page, SEG_2).fill(NEWER);
      await SENDERS['its own button'](page, SEG_2);
      await expect.poll(() => server.landedTexts(SEG_2)).toEqual([NEWER]);
      expect(questions()).toEqual([]);
    });

    test(`saved by ${sender}: a conflict answered then is told with its unit's name, and leaves the open unit alone`, async ({
      page,
    }) => {
      const { server, dialogs, answers } = await openUnit(page, { localized: true });
      server.colleagueSaves(OTHER);
      const first = server.holdNext();
      await box(page).fill(OLDER);
      await SENDERS[sender](page);
      await first.arrived;
      await leaveAndOpen(page, MODULE_2);
      await box(page, SEG_2).fill(NEWER);
      dialogs.length = 0;
      answers.accept = false;
      first.answer('ok'); // the server refuses it: the file has changed

      await expect(page.locator('#toast-container .toast-error')).toHaveText(
        `${MODULE}: ${CONFLICT}`
      );
      await settled(page);
      expect(dialogs).toEqual([]);
      await expect(box(page, SEG_2)).toHaveValue(NEWER);
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
      await expect(page.locator('#global-save-indicator')).toHaveText('');
      await SENDERS['the autosave'](page); // still running, and it still saves the open unit
      await expect.poll(() => server.landedTexts(SEG_2)).toEqual([NEWER]);
    });

    test(`saved by ${sender}: a conflict answered while the unit list shows is told the same way`, async ({
      page,
    }) => {
      const { server, dialogs } = await openUnit(page, { localized: true });
      server.colleagueSaves(OTHER);
      const first = server.holdNext();
      await box(page).fill(OLDER);
      await SENDERS[sender](page);
      await first.arrived;
      await page.locator('#btn-back').click();
      await expect(page.locator('#editor-container')).toBeHidden();
      dialogs.length = 0;
      first.answer('ok');
      await expect(page.locator('#toast-container .toast-error')).toHaveText(
        `${MODULE}: ${CONFLICT}`
      );
      await settled(page);
      expect(dialogs).toEqual([]);
      await expect(page.locator('#editor-container')).toBeHidden();
    });

    test(`saved by ${sender}: leaves the draft a conflict reload promised to keep, when it is answered during that reload`, async ({
      page,
    }) => {
      const { server, questions } = await openUnit(page);
      const first = server.holdNext();
      await box(page).fill(OLDER);
      await SENDERS[sender](page);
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
      await SENDERS['its own button'](page, OTHER);
      await conflict.arrived;
      conflict.answer(409); // the question is accepted: the unit is loaded again, and the unsaved text is kept
      await unitAsked.promise;

      first.answer('ok');
      await landedAndAnswered(page, server, [OLDER]);
      expect(await storedDraft(page, OTHER)).toBe(NEWER);
      // The rows on the page now hold the text too, so wait until the reload has replaced them.
      await row(page, OTHER).evaluate((r) => r.setAttribute('data-before-reload', ''));
      unitAnswer.resolve();
      await expect(page.locator('[data-before-reload]')).toHaveCount(0, { timeout: 10000 });
      await expect(box(page, OTHER)).toHaveValue(NEWER);
      expect(questions().length).toBe(2); // the conflict and the draft, nothing for the late answer
    });

    test(`saved by ${sender}: a second conflict during a conflict reload asks nothing and keeps both drafts`, async ({
      page,
    }) => {
      const { server, questions } = await openUnit(page, { localized: true });
      const first = server.holdNext();
      await box(page).fill(OLDER);
      await SENDERS[sender](page);
      await first.arrived;
      const second = server.holdNext();
      await box(page, OTHER).fill(NEWER);
      await SENDERS['its own button'](page, OTHER);
      await second.arrived;
      const unitAsked = deferred();
      const unitAnswer = deferred();
      await page.route(`**${MODULE_PATH}`, async (route) => {
        unitAsked.resolve();
        await unitAnswer.promise;
        await route.fallback();
      });
      second.answer(409);
      await unitAsked.promise;

      first.answer(409);
      await settled(page);
      await settled(page);
      expect(questions().length).toBe(1);
      await expect(page.locator('#toast-container .toast')).toHaveCount(0);
      await row(page, OTHER).evaluate((r) => r.setAttribute('data-before-reload', ''));
      unitAnswer.resolve();
      await expect(page.locator('[data-before-reload]')).toHaveCount(0, { timeout: 10000 });
      await expect(box(page)).toHaveValue(OLDER);
      await expect(box(page, OTHER)).toHaveValue(NEWER);
    });
  }

  test('"Vista allt" that fails then does not say so beside the open unit\'s button', async ({
    page,
  }) => {
    const { first } = await leaveAndReopen(page, '"Vista allt"');
    first.answer(500);
    await expect(page.locator('#toast-container .toast-error')).toBeVisible(); // the retry queue's own message
    await expect(page.locator('#btn-save-all')).toBeEnabled();
    await expect(page.locator('#global-save-indicator')).toHaveText('');
  });
});
