// @ts-check
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { loginAs } = require('./helpers/auth');

/**
 * The localization editor (Pass 2) has one save of a unit on its way at a time, and a retry sends the text as it is
 * then (§C218, D16; [USER] chose option A on 2026-12-12:
 * docs/superpowers/specs/2026-12-12-pass2-one-save-at-a-time-design.md).
 *
 * Three senders save a segment: its own button, "Vista allt" and the 60 s autosave. Each used to keep a copy of a failed
 * request and send the copy again later, so an older text could land after a newer one. Here a save waits in its unit's
 * line and is put together when its turn comes; what is tried again is the rows, never a request. Opening the unit
 * waits in the same line, as do a version restore and a head editor's approval, which write the unit's file too.
 *
 * Every test ends with the same check (saidSavedIsSaved): where the page says saved, the server holds that text.
 *
 * The unit's endpoints are STUBBED with page.route, as localization-drafts-per-person.spec.js does. The stub keeps what
 * the server would hold: per unit the file's texts and its time, and it refuses a save as the routes do (409 when the
 * save's `lastModified` is more than 1 ms off the file's; not asked when either is missing). `landed` lists each
 * segment's text in the order it was written, `sent` every request. The page's autosave, draft and retry timers run only
 * when a test ticks them.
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
const FAITHFUL = 'Hitinn var 50 °F.';
const SAVED = `${FAITHFUL} Vistaður texti.`; // a localized unit's text as the spec opens it
const OLDER = `${FAITHFUL} Eldri texti.`;
const NEWER = `${FAITHFUL} Nýrri texti.`;
const NEWEST = `${FAITHFUL} Nýjasti texti.`;
const COLLEAGUES = `${FAITHFUL} Texti annars.`;
const RESTORED = `${FAITHFUL} Texti eldri útgáfu.`;
const BLOCKED = `${NEWER} [[i:`; // an open marker: the page's own check refuses to send it
const CONFLICT =
  'Einingin hefur verið breytt af öðrum notanda. Endurhlaðið til að sjá nýjustu útgáfu.';
const SETTLED = 'Edit is not pending';

const NOT_SAVED = 'Vista mistókst. Vinsamlegast reyndu aftur.';
const TRYING_AGAIN = 'Vista mistókst — reyni aftur...';
const SAVED_LATER = 'Vista tókst eftir endurtilraun';
const GAVE_UP = 'Vista mistókst eftir 3 tilraunir. Vinsamlegast reyndu aftur.';

const RUN_ID = Date.now();
const PERSON = { id: 34000 + (RUN_ID % 1000), username: `e2e-locoverlap-${RUN_ID}` };

const cssId = (segmentId) => segmentId.replace(/[^a-zA-Z0-9-]/g, '_'); // edCssId()
/** @param {import('@playwright/test').Page} page */
const box = (page, segmentId = SEG) => page.locator(`#ta-${cssId(segmentId)}`);
const row = (page, segmentId = SEG) => page.locator(`#row-${cssId(segmentId)}`);
const indicator = (page, segmentId = SEG) => page.locator(`#ind-${cssId(segmentId)}`);
const picker = (page, segmentId = SEG) => page.locator(`#cat-${cssId(segmentId)}`);
const statusText = (page) => page.locator('#save-status-text');
const toasts = (page, type) => page.locator(`#toast-container .toast-${type}`);
/**
 * How often each box of a type said its text. The same text shown again while its box is on the page adds no box
 * (IR-18): the box counts it in data-shown. So a count of boxes alone cannot see a message shown twice.
 */
const timesShown = (page, type) =>
  toasts(page, type).evaluateAll((els) => els.map((e) => e.getAttribute('data-shown')));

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
 * at that moment, or refused if the file has changed meanwhile. 'network' and an HTTP status write nothing. 'lost' acts
 * as the server would, and then the answer is lost on its way: the page sees a network failure. A version restore and an
 * approval write the unit's file.
 * @param {import('@playwright/test').Page} page
 * @param {{localized?: boolean, review?: boolean}} [options] localized: the units have a localized file already, each
 *   segment with the text SAVED. review: the book's review tier is on, so a save is held for a head editor.
 */
async function stubUnits(page, { localized = false, review = false } = {}) {
  /** @type {Array<{path: string, moduleId: string, body: any, segments: Array<{segmentId: string, content: string, category?: string}>}>} */
  const sent = [];
  /** @type {Array<{segmentId: string, content: string}>} */
  const landed = [];
  /** @type {Array<{arrived: ReturnType<typeof deferred>, answer: ReturnType<typeof deferred>, reply: ReturnType<typeof deferred>}>} */
  const holds = [];
  /** The review tier's open edits, by segment. @type {Record<string, {content: string, category: string|null}>} */
  const held = {};
  /** The edits that were settled, by segment: the server still lists them. @type {Record<string, {content: string, status: string}>} */
  const past = {};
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
    sent.push({ path: name, moduleId: unitOf(route), body, segments });
    const hold = holds.shift();
    let how = 'ok';
    if (hold) {
      hold.arrived.resolve();
      how = await hold.answer.promise;
    }
    if (how === 'network') return route.abort('failed');
    if (how !== 'ok' && how !== 'lost')
      return route.fulfill({ status: how, json: { error: 'stub', message: 'stub' } });
    const reply = act(name, unitOf(route), body, segments);
    if (how === 'lost') return route.abort('failed');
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
  /** @type {string[]} */
  const opened = [];
  /** @type {Array<{arrived: ReturnType<typeof deferred>, answer: ReturnType<typeof deferred>}>} */
  const unitHolds = [];
  await page.route(`**${API}/${CHAPTER}/*`, async (route) => {
    const moduleId = unitOf(route);
    opened.push(moduleId);
    const hold = unitHolds.shift();
    if (hold) {
      hold.arrived.resolve();
      const how = await hold.answer.promise;
      if (how !== 'ok') return route.fulfill({ status: how, json: { error: 'stub' } });
    }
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
    route.fulfill({
      json: {
        enforceLocalizationReview: review,
        edits: Object.entries({ ...past, ...held })
          .filter(([segmentId]) => segmentId.startsWith(`${unitOf(route)}:`))
          .map(([segment_id, edit]) => ({
            id: segment_id,
            segment_id,
            status: held[segment_id] ? 'pending' : past[segment_id].status,
            editor_username: 'stub',
            original_content: FAITHFUL,
            edited_content: edit.content,
          })),
      },
    })
  );
  /** The approvals and rejections received, each with the text it was about. @type {string[]} */
  const judged = [];
  /** @type {Array<{arrived: ReturnType<typeof deferred>, answer: ReturnType<typeof deferred>}>} */
  const judgeHolds = [];
  // A head editor approves a held edit: it is written to the unit's file, which gets a new time. Or rejects it.
  function judge(segmentId, action) {
    if (action === 'approve')
      write(segmentId.split(':')[0], [{ segmentId, content: held[segmentId].content }]);
    past[segmentId] = {
      content: held[segmentId].content,
      status: action === 'approve' ? 'approved' : 'rejected',
    };
    delete held[segmentId];
  }
  await page.route(`**/api/localization-editor/loc-edit/*/*`, async (route) => {
    const [segmentId, action] = new URL(route.request().url()).pathname
      .split('/')
      .slice(4)
      .map(decodeURIComponent);
    const hold = judgeHolds.shift();
    if (hold) {
      hold.arrived.resolve();
      const how = await hold.answer.promise;
      if (how !== 'ok') return route.fulfill({ status: how, json: { error: 'stub' } });
    }
    // services/localizationReviewService.js: someone else has settled it
    if (!held[segmentId]) return route.fulfill({ status: 400, json: { error: SETTLED } });
    judged.push(`${action}: ${held[segmentId].content}`);
    judge(segmentId, action);
    return route.fulfill({ json: { success: true } });
  });
  await page.route(`**${API}/${CHAPTER}/*/versions`, (route) =>
    route.fulfill({
      json: {
        versions: [2, 1].map((version) => ({
          version,
          applied_by: 'x',
          applied_at: '2026-12-01 00:00:00',
          segments: 1,
        })),
      },
    })
  );
  /** @type {Array<{arrived: ReturnType<typeof deferred>, answer: ReturnType<typeof deferred>}>} */
  const restoreHolds = [];
  await page.route(`**${API}/${CHAPTER}/*/restore/*`, async (route) => {
    const moduleId = unitOf(route);
    const hold = restoreHolds.shift();
    if (hold) {
      hold.arrived.resolve();
      await hold.answer.promise;
    }
    write(
      moduleId,
      UNITS[moduleId].map((segmentId) => ({ segmentId, content: RESTORED }))
    );
    return route.fulfill({
      json: { success: true, snapshotVersion: 3, lastModified: files[moduleId].time },
    });
  });
  await page.route(`**${API}/${CHAPTER}/*/save`, answerSave('save'));
  await page.route(`**${API}/${CHAPTER}/*/save-all`, answerSave('save-all'));
  await page.route('**/c218-barrier', (route) => route.fulfill({ body: 'ok' }));

  return {
    sent,
    held,
    judged,
    opened,
    /** The text the server holds for `segmentId`: the edit that waits for review, else the file's, else the faithful. */
    holds: (segmentId) =>
      held[segmentId]?.content ?? files[segmentId.split(':')[0]].texts[segmentId] ?? FAITHFUL,
    /** The next request for a unit waits: `arrived` resolves when it comes in; answer('ok') or answer(status). */
    holdNextUnit() {
      const hold = { arrived: deferred(), answer: deferred() };
      unitHolds.push(hold);
      return { arrived: hold.arrived.promise, answer: hold.answer.resolve };
    },
    /** The next approval or rejection waits: `arrived` resolves when it comes in; answer('ok') or answer(status). */
    holdNextJudge() {
      const hold = { arrived: deferred(), answer: deferred() };
      judgeHolds.push(hold);
      return { arrived: hold.arrived.promise, answer: hold.answer.resolve };
    },
    /** Another head editor approves the held edit of `segmentId` in their own browser. */
    colleagueApproves: (segmentId) => judge(segmentId, 'approve'),
    /** The next version restore waits: `arrived` resolves when it comes in; answer() writes it and answers. */
    holdNextRestore() {
      const hold = { arrived: deferred(), answer: deferred() };
      restoreHolds.push(hold);
      return { arrived: hold.arrived.promise, answer: () => hold.answer.resolve() };
    },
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
 * The page's autosave, draft and retry timers run only when the test ticks them (tick(page, 'edAutoSave'),
 * 'edSaveDraft' or 'edTryAgain'); every other timer runs as usual. Install before the page loads.
 * @param {import('@playwright/test').Page} page
 */
async function installTickers(page) {
  await page.addInitScript(() => {
    /** @type {Map<number, {fn: Function, ms: number, again: boolean}>} */
    const live = new Map();
    let nextId = 1e9; // far above the browser's own timer ids
    for (const [set, clear, again] of /** @type {Array<[string, string, boolean]>} */ ([
      ['setInterval', 'clearInterval', true],
      ['setTimeout', 'clearTimeout', false],
    ])) {
      const realSet = window[set];
      const realClear = window[clear];
      // @ts-ignore - the page's own timers, wrapped for these callbacks
      window[set] = function (fn, ms, ...rest) {
        if (
          typeof fn === 'function' &&
          /^ed(AutoSave|SaveDraft|TryAgain|ClearSaid)$/.test(fn.name)
        ) {
          live.set(nextId, { fn, ms, again });
          return nextId++;
        }
        return realSet.call(window, fn, ms, ...rest);
      };
      // @ts-ignore
      window[clear] = function (id) {
        if (typeof id === 'number' && live.delete(id)) return;
        realClear.call(window, id);
      };
    }
    // @ts-ignore - the test's handle; resolves the waits of the timers of that name that ticked
    window.__tick = (name) => {
      const due = [...live].filter(([, timer]) => timer.fn.name === name);
      due.forEach(([id, timer]) => {
        if (!timer.again) live.delete(id);
        timer.fn();
      });
      return due.map(([, timer]) => timer.ms);
    };
    // @ts-ignore - the waits of the timers of that name that have not ticked yet
    window.__due = (name) => [...live.values()].filter((t) => t.fn.name === name).map((t) => t.ms);
  });
}

// @ts-ignore - set by installTickers
const tick = (page, name) => page.evaluate((n) => window.__tick(n), name);
// @ts-ignore - set by installTickers
const due = (page, name) => page.evaluate((n) => window.__due(n), name);

/**
 * The page is to try a failed save again: wait until it has set that timer, let it run, and return how long it was to
 * wait. Before a try the page asks who is signed in, and the stub does not answer that; so this waits for the answer.
 */
async function tryAgain(page) {
  await expect.poll(() => due(page, 'edTryAgain')).toHaveLength(1);
  const isAsk = (request) => request.url().endsWith('/api/auth/me');
  const asked = Promise.race([
    page.waitForEvent('requestfinished', isAsk),
    page.waitForEvent('requestfailed', isAsk),
  ]);
  const [ms] = await tick(page, 'edTryAgain');
  await asked;
  return ms;
}

/**
 * Open the first stubbed unit. Returns the stub, every dialog the page showed, and questions(): the dialogs that asked
 * something (a failed save's alert is not one). Each dialog is accepted unless `answers.accept` is set to false.
 * @param {import('@playwright/test').Page} page
 * @param {{localized?: boolean, review?: boolean}} [options] - see stubUnits
 */
async function openUnit(page, options) {
  const server = await stubUnits(page, options);
  current = server;
  /** @type {string[]} */
  const dialogs = [];
  const answers = { accept: true };
  page.on('dialog', (d) => {
    dialogs.push(`${d.type()}:${d.message()}`);
    (answers.accept || d.type() === 'alert' ? d.accept() : d.dismiss()).catch(() => {});
  });
  await page.goto('/localization');
  await openFromStart(page);
  return { server, dialogs, answers, questions: () => dialogs.filter((d) => !/^alert:/.test(d)) };
}

/** Someone else signs in in another tab of the same browser: from now on the server says it is `id`. */
const signInAs = (page, id) =>
  page.route('**/api/auth/me', (route) =>
    route.fulfill({ json: { authenticated: true, user: { id, role: 'admin' } } })
  );

/** On the page as it loads: choose the book and its chapter, and open the first unit. */
async function openFromStart(page) {
  await page.waitForLoadState('networkidle');
  await page.locator('#ed-book-select').selectOption(BOOK);
  const chapterSelect = page.locator('#ed-chapter-select');
  await expect
    .poll(() => chapterSelect.locator('option').count(), { timeout: 10000 })
    .toBeGreaterThan(1);
  await chapterSelect.selectOption(CHAPTER);
  await openFromList(page);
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

/**
 * Where the page says saved, the server holds that text: every row of the open unit that is not marked unsaved, and
 * every row at all when the status line says that everything is saved. Not asked of a text a colleague has written
 * since: the page cannot know of it. Asked of the rows as they stand, and once more with every row drawn: that draws
 * them again from what the page remembers, which need not be what a box showed.
 */
async function saidSavedIsSaved(page, server) {
  if (!(await page.locator('#editor-container').isVisible())) return;
  const read = () =>
    page.evaluate(
      ({ ids, allSaved }) => {
        const all = document.getElementById('save-status-text')?.textContent === allSaved;
        return ids.flatMap(([id, css]) => {
          const row = document.getElementById(`row-${css}`);
          if (!row || (!all && row.classList.contains('modified'))) return [];
          const box = /** @type {HTMLTextAreaElement} */ (document.getElementById(`ta-${css}`));
          return [[id, box.value]];
        });
      },
      {
        ids: Object.values(UNITS).flatMap((l) => l.map((id) => [id, cssId(id)])),
        allSaved: UI.save.allSaved,
      }
    );
  const asItStands = await read();
  await page.locator('#filter-type').selectOption('all');
  const said = [...asItStands, ...(await read())];
  const known = said.filter(([id]) => server.holds(id) !== COLLEAGUES);
  expect(known).toEqual(known.map(([id]) => [id, server.holds(id)]));
}

/** The three ways the page saves a segment. Each resolves once the page has acted on it. */
const SENDERS = {
  'its own button': (page, segmentId = SEG) =>
    row(page, segmentId).locator('.btn-save-seg').click(),
  // dispatched, not clicked: the page disables the button while a bulk save runs, and click() would wait for that
  '"Vista allt"': (page) => page.locator('#btn-save-all').dispatchEvent('click'),
  'the autosave': async (page) => expect(await tick(page, 'edAutoSave')).toEqual([60000]),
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

/** The text this tab's stored draft holds for `segmentId` at this moment; null when it holds none. */
const storedDraft = (page, segmentId = SEG) =>
  page.evaluate((id) => {
    const key = Object.keys(localStorage).find((k) => k.startsWith('loc-draft:'));
    const draft = key && JSON.parse(localStorage.getItem(key) || 'null');
    return (draft && draft.changes[id] && draft.changes[id].content) || null;
  }, segmentId);

/** The same after one tick of the draft timer, which writes the page's unsaved changes as they are now. */
async function draftedText(page, segmentId = SEG) {
  expect(await tick(page, 'edSaveDraft')).toHaveLength(1);
  return storedDraft(page, segmentId);
}

/** The stub of the test that runs, for the check after it. @type {Awaited<ReturnType<typeof stubUnits>>|null} */
let current = null;

test.beforeEach(async ({ page }) => {
  current = null;
  await loginAs(page, 'admin', PERSON.id, { username: PERSON.username, name: PERSON.username });
  await installTickers(page);
});

test.afterEach(async ({ page }) => {
  if (current) await saidSavedIsSaved(page, current);
});

/** The segment's save is on its way: typed, sent by `sender`, and not answered. */
async function sendAndHold(page, server, sender, { text = OLDER, segmentId = SEG, ...how } = {}) {
  const save = server.holdNext(how);
  await box(page, segmentId).fill(text);
  await SENDERS[sender](page, segmentId);
  await save.arrived;
  return save;
}

test.describe('an older text of a segment never lands after a newer one', () => {
  const PAIRS = /** @type {Array<[string, string]>} */ ([
    ['its own button', 'its own button'],
    ['its own button', '"Vista allt"'],
    ['its own button', 'the autosave'],
    ['"Vista allt"', 'its own button'],
    ['the autosave', 'its own button'],
    ['the autosave', '"Vista allt"'],
  ]);
  const UNIT_KINDS = /** @type {Array<[string, {localized?: boolean, review?: boolean}]>} */ ([
    ['a unit not localized yet', {}],
    ['a localized unit', { localized: true }],
    ['a unit under review', { localized: true, review: true }],
  ]);
  for (const [kind, options] of UNIT_KINDS) {
    for (const [first, second] of PAIRS) {
      test(`${kind}: saved by ${first}, then by ${second}: the second waits, and is sent by itself`, async ({
        page,
      }) => {
        const { server, questions } = await openUnit(page, options);
        const older = await sendAndHold(page, server, first);
        await box(page).fill(NEWER);
        await SENDERS[second](page);
        await settled(page);
        expect(server.sentTexts()).toEqual([OLDER]);

        older.answer('ok');
        await landedAndAnswered(page, server, [OLDER, NEWER]);
        await expect(statusText(page)).toHaveText(UI.save.allSaved);
        expect(questions()).toEqual([]); // the page's own save is no other person's change
      });

      for (const failure of [500, 'network']) {
        test(`${kind}: saved by ${first} (fails: ${failure}), then by ${second}: what is tried again is the newer text`, async ({
          page,
        }) => {
          const { server, questions } = await openUnit(page, options);
          const older = await sendAndHold(page, server, first);
          await box(page).fill(NEWER);
          await SENDERS[second](page);
          older.answer(failure);
          expect(await tryAgain(page)).toBe(1000);

          await landedAndAnswered(page, server, [NEWER]);
          await expect(statusText(page)).toHaveText(UI.save.allSaved);
          await settled(page);
          expect(server.sentTexts()).toEqual([OLDER, NEWER]); // and the second save had nothing left to send
          expect(questions()).toEqual([]);
        });
      }
    }
  }
});

test.describe('one save of a unit on its way at a time', () => {
  test('two rows of a localized unit saved right after each other both land, and nothing is asked', async ({
    page,
  }) => {
    const { server, dialogs } = await openUnit(page, { localized: true });
    const first = await sendAndHold(page, server, 'its own button');
    await box(page, OTHER).fill(NEWER);
    await SENDERS['its own button'](page, OTHER);
    await settled(page);
    expect(server.sentTexts(OTHER)).toEqual([]);

    first.answer('ok');
    await landedAndAnswered(page, server, [NEWER], OTHER);
    expect(server.sent.map((r) => r.body.lastModified)).toEqual([1000, 2000]); // the file time known when it was sent
    await expect(statusText(page)).toHaveText(UI.save.allSaved);
    expect(dialogs).toEqual([]);
  });

  test('a row whose save waits says "Vistar…", and the save takes the text the row holds when its turn comes', async ({
    page,
  }) => {
    const { server } = await openUnit(page);
    const first = await sendAndHold(page, server, 'its own button');
    await box(page, OTHER).fill(OLDER);
    await SENDERS['its own button'](page, OTHER);
    await expect(indicator(page, OTHER)).toHaveText(UI.save.saving);
    await box(page, OTHER).fill(NEWER);
    await expect(indicator(page, OTHER)).toHaveText(UI.save.saving);
    await expect(indicator(page, OTHER)).toHaveClass('save-indicator saving');
    await page.locator('#filter-type').selectOption('modified'); // draws the rows again
    await expect(indicator(page, OTHER)).toHaveText(UI.save.saving);

    first.answer('ok');
    await landedAndAnswered(page, server, [NEWER], OTHER);
    expect(server.sentTexts(OTHER)).toEqual([NEWER]);
    await expect(indicator(page, OTHER)).toHaveText(UI.save.saved);
  });

  for (const sender of Object.keys(SENDERS)) {
    test(`saved by ${sender} twice while it waits, and then refused: it was sent once`, async ({
      page,
    }) => {
      const { server } = await openUnit(page);
      const first = await sendAndHold(page, server, 'its own button', { segmentId: OTHER });
      await box(page).fill(NEWER);
      await SENDERS[sender](page);
      await SENDERS[sender](page);
      const second = server.holdNext();
      first.answer('ok');
      await second.arrived;
      second.answer(400); // a second one in the line would still have this text to send
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
      await settled(page);
      expect(server.sentTexts()).toEqual([NEWER]);
    });
  }

  for (const sender of Object.keys(SENDERS)) {
    test(`saved by ${sender} while a save already carries its text: nothing more is sent, and nothing is said`, async ({
      page,
    }) => {
      const { server, dialogs } = await openUnit(page);
      const first = await sendAndHold(page, server, 'its own button');
      await SENDERS[sender](page);
      first.answer('ok');
      await landedAndAnswered(page, server, [OLDER]);
      await settled(page);
      await expect(statusText(page)).toHaveText(UI.save.allSaved);
      await expect(indicator(page)).toHaveText(UI.save.saved);
      await expect(page.locator('#global-save-indicator')).toHaveText('');
      expect(server.sent).toHaveLength(1);
      expect(dialogs).toEqual([]);
    });
  }

  for (const sender of ['"Vista allt"', 'the autosave']) {
    test(`${sender} waits too, once however often it is asked, and then takes every unsaved row`, async ({
      page,
    }) => {
      const { server } = await openUnit(page);
      const first = await sendAndHold(page, server, 'its own button');
      await box(page).fill(NEWER);
      await box(page, OTHER).fill(NEWER);
      await SENDERS[sender](page);
      await SENDERS[sender](page);
      await settled(page);
      expect(server.sent).toHaveLength(1);
      await expect(statusText(page)).toHaveText(UI.save.unsaved(2));

      first.answer('ok');
      await landedAndAnswered(page, server, [OLDER, NEWER]);
      await settled(page);
      expect(server.landedTexts(OTHER)).toEqual([NEWER]);
      expect(server.sent).toHaveLength(2);
      await expect(statusText(page)).toHaveText(UI.save.allSaved);
    });
  }

  test('the "Vista allt" button is off from the press until its save has ended', async ({
    page,
  }) => {
    const { server } = await openUnit(page);
    const button = page.locator('#btn-save-all');
    const first = await sendAndHold(page, server, 'its own button');
    await box(page, OTHER).fill(NEWER);
    await SENDERS['"Vista allt"'](page);
    await expect(button).toBeDisabled();
    await expect(page.locator('#global-save-indicator')).toHaveText(UI.localization.savingBulk(2));
    first.answer('ok');
    await landedAndAnswered(page, server, [NEWER], OTHER);
    await expect(button).toBeEnabled();
    await expect(page.locator('#global-save-indicator')).toHaveText(UI.localization.savedBulk(1));
  });

  for (const sender of Object.keys(SENDERS)) {
    test(`saved by ${sender}: a text that became unsendable while it waited is not sent, and stays unsaved`, async ({
      page,
    }) => {
      const { server, dialogs } = await openUnit(page);
      const first = await sendAndHold(page, server, 'its own button', { segmentId: OTHER });
      await box(page).fill(NEWER);
      await SENDERS[sender](page);
      await box(page).fill(BLOCKED);
      first.answer('ok');
      await landedAndAnswered(page, server, [OLDER], OTHER);
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
      await expect(indicator(page)).toHaveText(UI.save.changed);
      await expect(indicator(page)).toHaveClass('save-indicator');
      expect(server.sentTexts()).toEqual([]);
      expect(dialogs).toEqual([]);
    });
  }

  test('a row whose text was not changed can still be saved as it is, and a double press saves it once', async ({
    page,
  }) => {
    const { server } = await openUnit(page);
    const save = server.holdNext();
    await SENDERS['its own button'](page);
    await save.arrived;
    await SENDERS['its own button'](page);
    save.answer('ok');
    await landedAndAnswered(page, server, [FAITHFUL]);
    await settled(page);
    expect(server.sentTexts()).toEqual([FAITHFUL]);
    await expect(row(page)).toHaveClass('segment-row saved');
  });

  for (const [why, failure] of /** @type {Array<[string, number]>} */ ([
    ['refused (400)', 400],
    ['in conflict (409)', 409],
  ])) {
    test(`a save that is ${why} does not block the next one`, async ({ page }) => {
      const { server, dialogs } = await openUnit(page);
      const first = await sendAndHold(page, server, 'its own button');
      // After a conflict the unit is loaded again and its draft restored: wait for rows that are not these.
      await row(page).evaluate((r) => r.setAttribute('data-before', ''));
      first.answer(failure);
      await expect.poll(() => dialogs.length).toBe(failure === 409 ? 2 : 1);
      if (failure === 409) await expect(page.locator('[data-before]')).toHaveCount(0);
      await expect(box(page)).toHaveValue(OLDER);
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
      const first = await sendAndHold(page, server, sender);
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
      const first = await sendAndHold(page, server, sender);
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
      const first = await sendAndHold(page, server, sender);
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

    test(`saved by ${sender} and refused, it did not land: the saved text put back meanwhile is saved`, async ({
      page,
    }) => {
      const { server, dialogs } = await openUnit(page, { localized: true });
      const first = await sendAndHold(page, server, sender);
      await box(page).fill(SAVED);
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1)); // it may land still
      first.answer(400);
      await expect(statusText(page)).toHaveText(UI.save.allSaved);
      await expect(row(page)).toHaveClass('segment-row saved');
      await expect(indicator(page)).toHaveText(UI.save.saved);
      expect(dialogs).toHaveLength(sender === 'the autosave' ? 0 : 1);
    });
  }

  test('a row the filter drew again while the save was on its way is marked too', async ({
    page,
  }) => {
    const { server } = await openUnit(page);
    const first = await sendAndHold(page, server, 'its own button');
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

test.describe('a save that failed is tried again', () => {
  // The server writes no version of the unit for an autosave (routes/localization-editor.js, I15-R5).
  for (const sender of Object.keys(SENDERS)) {
    test(`saved by ${sender}: both tries say whether it is the autosave`, async ({ page }) => {
      const { server } = await openUnit(page, { localized: true });
      const first = await sendAndHold(page, server, sender);
      first.answer(500);
      await tryAgain(page);
      await landedAndAnswered(page, server, [OLDER]);
      const mark = sender === 'the autosave' ? true : undefined;
      expect(server.sent.map((r) => r.body.autosave)).toEqual([mark, mark]);
    });
  }

  test('what "Vista allt" says of the last press is not cleared by the one before it', async ({
    page,
  }) => {
    const { server } = await openUnit(page, { localized: true });
    const beside = page.locator('#global-save-indicator');
    const first = await sendAndHold(page, server, '"Vista allt"');
    first.answer('ok');
    await expect(beside).toHaveText(UI.localization.savedBulk(1));
    const second = await sendAndHold(page, server, '"Vista allt"', { text: NEWER });
    second.answer(400);
    await expect(beside).toHaveText(UI.save.errorIndicator);
    expect(await tick(page, 'edClearSaid')).toEqual([3000]); // the first one's
    await expect(beside).toHaveText(UI.save.errorIndicator);
  });

  test('"Vista allt" refused: its error stays until nothing is unsaved, whatever saves it', async ({
    page,
  }) => {
    const { server } = await openUnit(page, { localized: true });
    const beside = page.locator('#global-save-indicator');
    await box(page, OTHER).fill(OLDER);
    const first = await sendAndHold(page, server, '"Vista allt"');
    first.answer(400);
    await expect(beside).toHaveText(UI.save.errorIndicator);
    await SENDERS['its own button'](page);
    await landedAndAnswered(page, server, [OLDER]);
    await expect(beside).toHaveText(UI.save.errorIndicator);
    await SENDERS['its own button'](page, OTHER);
    await landedAndAnswered(page, server, [OLDER], OTHER);
    await expect(beside).toHaveText('');
  });

  for (const sender of Object.keys(SENDERS)) {
    test(`saved by ${sender}: after 1, 2 and 4 seconds, then the page says it gave up and the text stays unsaved`, async ({
      page,
    }) => {
      const { server, dialogs } = await openUnit(page, { localized: true });
      const tries = [1, 2, 3, 4].map(() => server.holdNext());
      await box(page).fill(OLDER);
      await SENDERS[sender](page);
      for (const [n, wait] of [1000, 2000, 4000].entries()) {
        await tries[n].arrived;
        tries[n].answer(n === 1 ? 'network' : 500);
        expect(await tryAgain(page)).toBe(wait);
      }
      await tries[3].arrived;
      tries[3].answer(500);
      await expect(toasts(page, 'error')).toHaveText([TRYING_AGAIN, GAVE_UP]);
      expect(await timesShown(page, 'error')).toEqual(['1', '1']);
      await settled(page);
      expect(await due(page, 'edTryAgain')).toEqual([]);
      expect(server.sentTexts()).toEqual([OLDER, OLDER, OLDER, OLDER]);
      expect(new Set(server.sent.map((r) => `${r.path} ${r.body.autosave}`)).size).toBe(1); // each try like the first
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
      expect(dialogs).toEqual([]);

      await SENDERS['the autosave'](page); // goes on trying
      await landedAndAnswered(page, server, [OLDER]);
      await expect(statusText(page)).toHaveText(UI.save.allSaved);
    });

    test(`saved by ${sender}: with nothing typed since, the try that lands saves it and says so`, async ({
      page,
    }) => {
      const { server, questions } = await openUnit(page, { localized: true });
      const first = server.holdNext();
      await box(page).fill(OLDER);
      expect(await draftedText(page)).toBe(OLDER);
      await SENDERS[sender](page);
      await first.arrived;
      first.answer(500);
      await tryAgain(page);
      await landedAndAnswered(page, server, [OLDER]);

      await expect(toasts(page, 'success')).toHaveText([SAVED_LATER]);
      expect(await timesShown(page, 'success')).toEqual(['1']);
      await expect(statusText(page)).toHaveText(UI.save.allSaved);
      await expect(row(page)).toHaveClass('segment-row saved');
      expect(await storedDraft(page)).toBeNull();

      // And the page has the file time of that save: the next one is not refused as another person's.
      await box(page, OTHER).fill(NEWER);
      await SENDERS['its own button'](page, OTHER);
      await landedAndAnswered(page, server, [NEWER], OTHER);
      expect(questions()).toEqual([]);
    });

    test(`saved by ${sender}: the saved text put back meanwhile is unsaved until the next try has sent it`, async ({
      page,
    }) => {
      const { server } = await openUnit(page, { localized: true });
      const first = await sendAndHold(page, server, sender);
      first.answer(500);
      await expect.poll(() => due(page, 'edTryAgain')).toEqual([1000]);
      await box(page).fill(SAVED);
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1)); // the server may have written the other text
      await tryAgain(page);
      await landedAndAnswered(page, server, [SAVED]);
      await expect(statusText(page)).toHaveText(UI.save.allSaved);
    });

    test(`saved by ${sender}: a save the server wrote, its answer lost, is written over by the text of the next try`, async ({
      page,
    }) => {
      const { server, questions } = await openUnit(page);
      const first = await sendAndHold(page, server, sender);
      first.answer('lost');
      await expect.poll(() => due(page, 'edTryAgain')).toEqual([1000]);
      expect(server.landedTexts()).toEqual([OLDER]);
      await box(page).fill(FAITHFUL); // what the page last knew as saved
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
      await tryAgain(page);
      await landedAndAnswered(page, server, [OLDER, FAITHFUL]);
      await expect(statusText(page)).toHaveText(UI.save.allSaved);
      expect(questions()).toEqual([]);
    });
  }

  test('a text put back and tried again is unsaved still while an earlier one may have been written', async ({
    page,
  }) => {
    const { server } = await openUnit(page);
    const first = await sendAndHold(page, server, 'its own button');
    const second = server.holdNext();
    first.answer('lost');
    await expect.poll(() => due(page, 'edTryAgain')).toEqual([1000]);
    await box(page).fill(FAITHFUL);
    await tryAgain(page);
    await second.arrived;
    second.answer(500); // the server holds OLDER, whatever the page has sent since
    await expect.poll(() => due(page, 'edTryAgain')).toEqual([2000]);
    await box(page).fill(NEWER);
    await box(page).fill(FAITHFUL); // the page judges the row again
    await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
    await expect(row(page)).toHaveClass(/\bmodified\b/);
    await tryAgain(page);
    await landedAndAnswered(page, server, [OLDER, FAITHFUL]);
  });

  test('a localized unit: a save whose answer was lost brings the conflict question, and no text is lost', async ({
    page,
  }) => {
    // The one conflict without another person that the design leaves: the server moved the file's time, unheard.
    const { server, questions } = await openUnit(page, { localized: true });
    const first = await sendAndHold(page, server, 'its own button');
    await box(page, OTHER).fill(NEWER);
    first.answer('lost');
    await tryAgain(page);
    await expect.poll(() => questions().length).toBe(2); // the conflict, then the draft
    expect(questions()[0]).toContain('breytt af öðrum notanda');
    await expect(box(page, OTHER)).toHaveValue(NEWER);
    await expect(statusText(page)).toHaveText(UI.save.unsaved(1)); // the other row; this one is as the server has it
    await expect(box(page)).toHaveValue(OLDER);
  });

  test('only the rows whose save failed are sent again', async ({ page }) => {
    const { server } = await openUnit(page);
    const first = await sendAndHold(page, server, '"Vista allt"');
    first.answer(500);
    await expect.poll(() => due(page, 'edTryAgain')).toEqual([1000]);
    await box(page, OTHER).fill(NEWER);
    await tryAgain(page);
    await landedAndAnswered(page, server, [OLDER]);
    expect(server.sentTexts(OTHER)).toEqual([]);
    await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
  });

  test('the next try takes the category picked meanwhile', async ({ page }) => {
    const { server } = await openUnit(page, { localized: true, review: true });
    await picker(page).selectOption('formatting');
    const first = await sendAndHold(page, server, 'its own button');
    first.answer(500);
    await expect.poll(() => due(page, 'edTryAgain')).toEqual([1000]);
    await picker(page).selectOption('unit-conversion');
    await tryAgain(page);
    await landedAndAnswered(page, server, [OLDER]);
    expect(server.held[SEG].category).toBe('unit-conversion');
  });

  test('a "Vista allt" that lands at the second try leaves the person in the box they type in', async ({
    page,
  }) => {
    const { server } = await openUnit(page, { localized: true });
    const first = await sendAndHold(page, server, '"Vista allt"');
    first.answer(500);
    await expect.poll(() => due(page, 'edTryAgain')).toEqual([1000]);
    await box(page, OTHER).fill(`${SAVED} a`);
    await page.keyboard.press('ArrowLeft'); // the caret stands before the last letter
    await tryAgain(page);
    await landedAndAnswered(page, server, [OLDER]);
    await expect(indicator(page)).toHaveText(UI.save.saved);
    await expect(box(page, OTHER)).toBeFocused();
    await page.keyboard.type('b');
    await expect(box(page, OTHER)).toHaveValue(`${SAVED} ba`);
  });

  test('a "Vista allt" that lands leaves a selection as it was made: from its end to its start', async ({
    page,
  }) => {
    const { server } = await openUnit(page, { localized: true });
    const first = await sendAndHold(page, server, '"Vista allt"');
    await box(page, OTHER).fill('abc');
    await page.keyboard.press('Shift+ArrowLeft');
    first.answer('ok');
    await expect(indicator(page)).toHaveText(UI.save.saved);
    await page.keyboard.press('Shift+ArrowLeft'); // selects one letter more
    await page.keyboard.type('d');
    await expect(box(page, OTHER)).toHaveValue('ad');
  });

  test('when the tab is closed, the text is offered as a draft, and the next page sends nothing by itself', async ({
    page,
  }) => {
    const { server, questions } = await openUnit(page, { localized: true });
    const first = await sendAndHold(page, server, 'its own button');
    first.answer(500);
    await expect.poll(() => due(page, 'edTryAgain')).toEqual([1000]);
    await page.reload(); // as closing the tab: the browser asks, and everything the page held in memory goes
    expect(questions()).toEqual(['beforeunload:']);
    await page.waitForLoadState('networkidle');
    const queued = await page.evaluate(() =>
      Object.entries(localStorage).filter(([k, v]) => k.startsWith('saveRetryQueue') && v !== '[]')
    );
    expect(queued).toEqual([]);
    await openFromStart(page);
    expect(questions().at(-1)).toBe(`confirm:${UI.confirm.draftRecovery(1)}`);
    await expect(box(page)).toHaveValue(OLDER);
    await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
    await settled(page);
    expect(server.sentTexts()).toEqual([OLDER]); // the one that failed
  });

  test('a text that is unsendable by then ends the tries', async ({ page }) => {
    const { server, dialogs } = await openUnit(page);
    const first = await sendAndHold(page, server, 'its own button');
    first.answer(500);
    await expect.poll(() => due(page, 'edTryAgain')).toEqual([1000]);
    await box(page).fill(BLOCKED);
    await tryAgain(page);
    await settled(page);
    expect(await due(page, 'edTryAgain')).toEqual([]);
    expect(server.sentTexts()).toEqual([OLDER]);
    await expect(indicator(page)).toHaveText(UI.save.changed);
    await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
    expect(dialogs).toEqual([]);
  });

  test('a try that the server refuses is the last one', async ({ page }) => {
    const { server, dialogs } = await openUnit(page);
    const first = await sendAndHold(page, server, 'its own button');
    const second = server.holdNext();
    first.answer(500);
    await tryAgain(page);
    await second.arrived;
    second.answer(400);
    await expect.poll(() => dialogs).toEqual([`alert:${UI.common.errorSaving}stub`]);
    await settled(page);
    expect(await due(page, 'edTryAgain')).toEqual([]);
    await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
  });

  for (const [who, answer] of /** @type {Array<[string, object]>} */ ([
    ['someone else is signed in', { authenticated: true, user: { id: 1, role: 'admin' } }],
    ['nobody is signed in', { authenticated: false }],
  ])) {
    test(`${who} by then: nothing more is sent, and the page says it was not saved (§C218)`, async ({
      page,
    }) => {
      const { server } = await openUnit(page);
      const first = await sendAndHold(page, server, 'its own button');
      await page.route('**/api/auth/me', (route) => route.fulfill({ json: answer }));
      first.answer(500);
      await tryAgain(page);
      await expect(toasts(page, 'error')).toHaveText([TRYING_AGAIN, NOT_SAVED]);
      expect(await timesShown(page, 'error')).toEqual(['1', '1']);
      await settled(page);
      expect(await due(page, 'edTryAgain')).toEqual([]);
      expect(server.sentTexts()).toEqual([OLDER]);
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
      await page.unroute('**/api/auth/me');
    });
  }

  test('someone else is signed in by then: what waits behind it is not sent either (§C218)', async ({
    page,
  }) => {
    const { server } = await openUnit(page);
    const first = await sendAndHold(page, server, 'its own button');
    await box(page, OTHER).fill(NEWER);
    await SENDERS['its own button'](page, OTHER);
    await signInAs(page, 1);
    first.answer(500);
    await tryAgain(page);
    await expect(indicator(page, OTHER)).not.toHaveText(UI.save.saving);
    await settled(page);
    expect(server.sentTexts(OTHER)).toEqual([]);
    await expect(statusText(page)).toHaveText(UI.save.unsaved(2));
    await page.unroute('**/api/auth/me');
  });

  test('a try that cannot ask who is signed in sends nothing, and counts as one that failed', async ({
    page,
  }) => {
    const { server } = await openUnit(page);
    const first = await sendAndHold(page, server, 'its own button');
    await page.route('**/api/auth/me', (route) => route.abort('failed'));
    first.answer('network');
    expect(await tryAgain(page)).toBe(1000);
    expect(await tryAgain(page)).toBe(2000);
    await expect.poll(() => due(page, 'edTryAgain')).toEqual([4000]); // the second question has failed too
    expect(server.sentTexts()).toEqual([OLDER]);
    await page.unroute('**/api/auth/me');
    expect(await tryAgain(page)).toBe(4000);
    await landedAndAnswered(page, server, [OLDER]);
  });
});

test.describe('a conflict stops the saves that wait, and is asked about once', () => {
  for (const sender of Object.keys(SENDERS)) {
    test(`saved by ${sender}, the question declined: the waiting texts stay unsaved, and the next press is sent`, async ({
      page,
    }) => {
      const { server, questions, answers } = await openUnit(page, { localized: true });
      answers.accept = false;
      server.colleagueSaves(OTHER);
      const first = await sendAndHold(page, server, sender);
      await box(page).fill(NEWER);
      await SENDERS['its own button'](page);
      await SENDERS['"Vista allt"'](page);
      first.answer('ok'); // refused: the file has changed
      await expect.poll(() => questions().length).toBe(1);
      await settled(page);
      await settled(page);
      expect(server.sentTexts()).toEqual([OLDER]);
      expect(questions()).toHaveLength(1);
      await expect(box(page)).toHaveValue(NEWER);
      await expect(indicator(page)).toHaveText(UI.save.changed);
      await expect(row(page)).toHaveClass(/\bmodified\b/);
      expect(await tick(page, 'edAutoSave')).toEqual([]); // no autosave asks again
      expect(await draftedText(page)).toBe(NEWER);

      await SENDERS['its own button'](page);
      await expect.poll(() => questions().length).toBe(2);
      expect(server.sentTexts()).toEqual([OLDER, NEWER]);
    });

    test(`saved by ${sender}, the question accepted: every unsaved text is there again, and none was sent`, async ({
      page,
    }) => {
      const { server, questions } = await openUnit(page, { localized: true });
      server.colleagueSaves(SEG_2, MODULE); // a change elsewhere in the unit
      const first = await sendAndHold(page, server, sender);
      await box(page, OTHER).fill(NEWER);
      await SENDERS['its own button'](page, OTHER);
      first.answer('ok');
      await expect.poll(() => questions().length).toBe(2); // the conflict, and the draft
      await expect(box(page)).toHaveValue(OLDER);
      await expect(box(page, OTHER)).toHaveValue(NEWER);
      await expect(statusText(page)).toHaveText(UI.save.unsaved(2));
      await expect(page.locator('#btn-save-all')).toBeEnabled();
      await expect(page.locator('#global-save-indicator')).toHaveText('');
      expect(server.sentTexts(OTHER)).toEqual([]);

      await SENDERS['"Vista allt"'](page); // with the new file time
      await landedAndAnswered(page, server, [OLDER]);
      expect(server.landedTexts(OTHER)).toEqual([NEWER]);
      expect(questions()).toHaveLength(2);
    });
  }

  test('a real change by someone else is still a conflict after a later try has landed', async ({
    page,
  }) => {
    const { server, questions } = await openUnit(page, { localized: true });
    const first = await sendAndHold(page, server, 'its own button');
    first.answer(500);
    await tryAgain(page);
    await landedAndAnswered(page, server, [OLDER]);

    server.colleagueSaves(OTHER);
    await box(page).fill(NEWER);
    await SENDERS['its own button'](page);
    await expect.poll(() => questions()[0]).toContain('breytt af öðrum notanda');
    expect(server.landedTexts()).toEqual([OLDER]);
  });
});

test.describe('the category a save carries', () => {
  test('one picked after the save was sent goes with the next one', async ({ page }) => {
    const { server } = await openUnit(page);
    const first = await sendAndHold(page, server, 'its own button');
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
      const first = await sendAndHold(page, server, sender);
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

test.describe('a unit that is left', () => {
  for (const sender of Object.keys(SENDERS)) {
    test(`saved by ${sender}: opened again, it waits for its own last save and shows what that save wrote`, async ({
      page,
    }) => {
      const { server, questions } = await openUnit(page, { localized: true });
      const first = await sendAndHold(page, server, sender);
      await page.locator('#btn-back').click();
      await page.locator('#ed-chapter-select').dispatchEvent('change');
      await page.locator('#modules-list .module-item.clickable', { hasText: MODULE }).click();
      await settled(page);
      expect(server.opened).toEqual([MODULE]); // not asked for again yet
      await expect(page.locator('#editor-container')).toBeHidden();

      first.answer('ok');
      await expect(box(page)).toHaveValue(OLDER);
      await expect(statusText(page)).toHaveText(UI.save.allSaved);
      await expect(page.locator('#btn-save-all')).toBeEnabled();
      await box(page).fill(NEWER);
      await SENDERS['its own button'](page);
      await landedAndAnswered(page, server, [OLDER, NEWER]);
      expect(questions()).toHaveLength(1); // "Til baka" asked about the unsaved text; no conflict
    });

    test(`saved by ${sender}: a try again ends with a yes to "Til baka", and holds nothing back`, async ({
      page,
    }) => {
      const { server, questions } = await openUnit(page, { localized: true });
      const first = await sendAndHold(page, server, sender);
      first.answer(500);
      await expect.poll(() => due(page, 'edTryAgain')).toEqual([1000]);
      await leaveAndOpen(page); // the timer has not run, and the unit opens
      expect(questions()).toEqual([`confirm:${UI.confirm.leaveUnsaved}`]);
      expect(await due(page, 'edTryAgain')).toEqual([]);
      await expect(box(page)).toHaveValue(SAVED);
      await expect(statusText(page)).toHaveText(UI.save.allSaved);
      await settled(page);
      expect(server.sentTexts()).toEqual([OLDER]);
      await expect(toasts(page, 'error')).toHaveText([TRYING_AGAIN]); // the question said it: nothing more to say
      expect(await timesShown(page, 'error')).toEqual(['1']);
    });

    test(`saved by ${sender}: one that fails only after the unit was left is told with its name, and is not sent again`, async ({
      page,
    }) => {
      const { server, dialogs } = await openUnit(page, { localized: true });
      const first = await sendAndHold(page, server, sender);
      await leaveAndOpen(page, MODULE_2);
      dialogs.length = 0;
      first.answer(500);
      await expect(toasts(page, 'error')).toHaveText([`${MODULE}: ${NOT_SAVED}`]);
      expect(await timesShown(page, 'error')).toEqual(['1']);
      await settled(page);
      expect(await due(page, 'edTryAgain')).toEqual([]);
      expect(server.sentTexts()).toEqual([OLDER]);
      expect(dialogs).toEqual([]);
    });

    test(`saved by ${sender}: the answer changes nothing in another unit, opened meanwhile`, async ({
      page,
    }) => {
      const { server, questions, dialogs } = await openUnit(page, { localized: true });
      const first = await sendAndHold(page, server, sender);
      await leaveAndOpen(page, MODULE_2); // does not wait
      dialogs.length = 0;
      await expect(page.locator('#btn-save-all')).toBeEnabled();
      await expect(page.locator('#global-save-indicator')).toHaveText('');
      await box(page, SEG_2).fill(NEWER);
      first.answer('ok');
      await landedAndAnswered(page, server, [OLDER]);
      await expect(box(page, SEG_2)).toHaveValue(NEWER);
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
      await expect(page.locator('#global-save-indicator')).toHaveText('');
      expect(await draftedText(page, SEG_2)).toBe(NEWER);

      await SENDERS['its own button'](page, SEG_2);
      await landedAndAnswered(page, server, [NEWER], SEG_2); // sent with its own file's time
      expect(questions()).toEqual([]);
    });

    for (const where of ['another unit is open', 'the unit list shows']) {
      test(`saved by ${sender}: a conflict answered while ${where} is told with its unit's name, and asks nothing`, async ({
        page,
      }) => {
        const { server, dialogs } = await openUnit(page, { localized: true });
        server.colleagueSaves(OTHER);
        const first = await sendAndHold(page, server, sender);
        if (where === 'the unit list shows') await page.locator('#btn-back').click();
        else {
          await leaveAndOpen(page, MODULE_2);
          await box(page, SEG_2).fill(NEWER);
        }
        dialogs.length = 0;
        first.answer('ok'); // the server refuses it: the file has changed
        await expect(toasts(page, 'error')).toHaveText([`${MODULE}: ${CONFLICT}`]);
        expect(await timesShown(page, 'error')).toEqual(['1']);
        await settled(page);
        expect(dialogs).toEqual([]);
        if (where === 'the unit list shows') {
          await expect(page.locator('#editor-container')).toBeHidden();
          return;
        }
        await expect(box(page, SEG_2)).toHaveValue(NEWER);
        await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
        await SENDERS['the autosave'](page); // still running, and it still saves the open unit
        await landedAndAnswered(page, server, [NEWER], SEG_2);
      });
    }
  }

  for (const sender of Object.keys(SENDERS)) {
    test(`saved by ${sender} while another save is on its way, its unit then left: nothing is sent, not the next unit's text either`, async ({
      page,
    }) => {
      const { server } = await openUnit(page, { localized: true });
      const first = await sendAndHold(page, server, 'its own button');
      await box(page, OTHER).fill(NEWER);
      await SENDERS[sender](page, OTHER);
      await leaveAndOpen(page, MODULE_2);
      await box(page, SEG_2).fill(NEWER);
      first.answer('ok');
      await landedAndAnswered(page, server, [OLDER]);
      await settled(page);
      expect(server.sent).toHaveLength(1);
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
    });
  }

  test('the "Vista allt" button of the unit open now is not let go by the answer to another unit', async ({
    page,
  }) => {
    const { server } = await openUnit(page, { localized: true });
    const first = await sendAndHold(page, server, '"Vista allt"');
    await leaveAndOpen(page, MODULE_2);
    const second = await sendAndHold(page, server, '"Vista allt"', {
      text: NEWER,
      segmentId: SEG_2,
    });
    first.answer('ok');
    await landedAndAnswered(page, server, [OLDER]);
    await expect(page.locator('#btn-save-all')).toBeDisabled();
    second.answer('ok');
    await landedAndAnswered(page, server, [NEWER], SEG_2);
    await expect(page.locator('#btn-save-all')).toBeEnabled();
  });

  // A save of a row as it is holds no unsaved text. Leaving ends it all the same, so it is asked about too.
  for (const [
    what,
    options,
    prepare,
  ] of /** @type {Array<[string, object, (page: any) => Promise<any>]>} */ ([
    ['a row saved as it is', {}, async () => {}],
    [
      'a row with only a category picked, review on',
      { localized: true, review: true },
      (page) => picker(page).selectOption('formatting'),
    ],
  ])) {
    test(`${what}: "Til baka" asks while its save is to be tried again, and a no lets it land`, async ({
      page,
    }) => {
      const { server, answers, questions } = await openUnit(page, options);
      await prepare(page);
      const first = server.holdNext();
      await SENDERS['its own button'](page);
      await first.arrived;
      first.answer(500);
      await expect.poll(() => due(page, 'edTryAgain')).toEqual([1000]);
      answers.accept = false;
      await page.locator('#btn-back').click();
      expect(questions()).toEqual([`confirm:${UI.confirm.leaveUnsaved}`]);
      await tryAgain(page);
      await expect.poll(() => server.landedTexts()).toHaveLength(1);
      await settled(page);
      await page.locator('#btn-back').click(); // control: nothing is under way any more
      await expect(page.locator('#editor-container')).toBeHidden();
      expect(questions()).toHaveLength(1);
    });
  }

  test('a row saved as it is while another save is on its way: "Til baka" asks, and so does the browser', async ({
    page,
  }) => {
    const { server, answers, questions } = await openUnit(page);
    const first = server.holdNext();
    await SENDERS['its own button'](page);
    await first.arrived;
    await SENDERS['its own button'](page, OTHER);
    answers.accept = false;
    await page.locator('#btn-back').click();
    await page.close({ runBeforeUnload: true });
    await expect.poll(questions).toEqual([`confirm:${UI.confirm.leaveUnsaved}`, 'beforeunload:']);
    first.answer('ok');
    await landedAndAnswered(page, server, [FAITHFUL], OTHER);
  });

  test('a row saved as it is and refused: "Til baka" does not ask while the unit is loaded again', async ({
    page,
  }) => {
    const { server, questions } = await openUnit(page, { localized: true });
    server.colleagueSaves(OTHER);
    const unit = server.holdNextUnit();
    await SENDERS['its own button'](page);
    await unit.arrived;
    await page.locator('#btn-back').click();
    await expect(page.locator('#editor-container')).toBeHidden();
    unit.answer('ok');
    await settled(page);
    expect(questions()).toHaveLength(1); // the conflict
  });

  test('a row saved as it is, waiting behind an approval: "Til baka" asks', async ({ page }) => {
    const { server, answers, questions } = await openUnit(page, { localized: true, review: true });
    await box(page).fill(OLDER);
    await SENDERS['"Vista allt"'](page);
    await landedAndAnswered(page, server, [OLDER]);
    const judging = server.holdNextJudge();
    await page.locator('.loc-approve').click();
    await judging.arrived;
    await SENDERS['its own button'](page, OTHER);
    answers.accept = false;
    await page.locator('#btn-back').click();
    expect(questions()).toEqual([`confirm:${UI.confirm.leaveUnsaved}`]);
    judging.answer('ok');
    await expect.poll(() => server.judged).toEqual([`approve: ${OLDER}`]);
    await expect.poll(() => server.opened.length).toBe(2); // the unit is still open: it is loaded again
  });

  test('an expired sign-in: the page goes to sign-in and asks nothing when no text is unsaved', async ({
    page,
  }) => {
    const { server, dialogs, questions } = await openUnit(page, { localized: true, review: true });
    await box(page).fill(OLDER);
    await SENDERS['"Vista allt"'](page);
    await landedAndAnswered(page, server, [OLDER]);
    const judging = server.holdNextJudge();
    await page.locator('.loc-approve').click();
    await judging.arrived;
    await SENDERS['its own button'](page, OTHER); // a row as it is, waiting
    judging.answer(401);
    await page.waitForURL('**/login*');
    current = null;
    expect(questions()).toEqual([]);
    expect(dialogs).toEqual([]); // M3: nor the approval's alert, which raced the move to sign-in as a save's did
  });

  test('an expired sign-in, answered to a row saved as it is: the page asks nothing and raises no alert', async ({
    page,
  }) => {
    const { server, dialogs, questions } = await openUnit(page, { localized: true });
    const first = server.holdNext();
    await SENDERS['its own button'](page);
    await first.arrived;
    first.answer(401);
    await page.waitForURL('**/login*');
    current = null;
    expect(questions()).toEqual([]);
    expect(dialogs).toEqual([]); // M3: an alert here raced the move to sign-in (:1615's failures in CI)
  });

  /**
   * The sign-in expires, as it does on the server: from here every `/api/**` request is answered 401, "who is signed
   * in" says nobody, and sign-in itself still answers (the test's stub). Registered last, so it comes before the unit's
   * stubs.
   */
  const expireSignIn = (page) =>
    page.route('**/api/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/auth/me')
        return route.fulfill({ json: { authenticated: false, loginUrl: '/api/auth/login' } });
      if (path.startsWith('/api/auth/login')) return route.fallback();
      return route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Authentication required' }),
      });
    });

  test('after "stay" at the leave question, the next "Vista allt" asks again (E2)', async ({
    page,
  }) => {
    await page.route('**/api/auth/login*', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Innskráning</title>' })
    );
    const { dialogs, answers } = await openUnit(page, { localized: true });
    answers.accept = false; // "stay"
    await box(page).fill(NEWER);
    await expireSignIn(page);
    await SENDERS['"Vista allt"'](page);
    await expect.poll(() => dialogs).toEqual(['beforeunload:']);
    await expect(page.locator('#editor-container')).toBeVisible();
    await expect(page.locator('#btn-save-all')).toBeEnabled();
    answers.accept = true;
    await SENDERS['"Vista allt"'](page);
    await expect.poll(() => dialogs).toEqual(['beforeunload:', 'beforeunload:']);
    await page.waitForURL('**/api/auth/login*');
    current = null;
  });

  test('after "stay" at the leave question, the next save asks again, and the text typed since is kept (E2)', async ({
    page,
  }) => {
    await page.route('**/api/auth/login*', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Innskráning</title>' })
    );
    const { dialogs, answers } = await openUnit(page, { localized: true });
    answers.accept = false; // "stay"
    await box(page).fill(NEWER);
    await expireSignIn(page);
    await SENDERS['its own button'](page);
    await expect.poll(() => dialogs).toEqual(['beforeunload:']);
    await expect(page.locator('#editor-container')).toBeVisible();
    const typedSince = `${NEWER} Aftur.`;
    await box(page).fill(typedSince);
    answers.accept = true;
    await SENDERS['its own button'](page);
    await expect.poll(() => dialogs).toEqual(['beforeunload:', 'beforeunload:']);
    await page.waitForURL('**/api/auth/login*');
    current = null;
    const kept = await page.evaluate(
      (t) => Object.keys(localStorage).filter((k) => (localStorage.getItem(k) || '').includes(t)),
      typedSince
    );
    expect(kept).not.toEqual([]);
  });

  test('after "stay", the next approval asks again: the sign-in has expired, so its first request is answered 401 (E2)', async ({
    page,
  }) => {
    await page.route('**/api/auth/login*', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Innskráning</title>' })
    );
    const { server, dialogs, answers } = await openUnit(page, { localized: true, review: true });
    await box(page).fill(OLDER);
    await SENDERS['"Vista allt"'](page);
    await landedAndAnswered(page, server, [OLDER]);
    await box(page).fill(NEWER); // unsaved: the leave question is asked
    await expireSignIn(page);
    answers.accept = false; // "stay"
    await page.locator('.loc-approve').click();
    await expect.poll(() => dialogs).toEqual(['beforeunload:']);
    await expect(page.locator('#editor-container')).toBeVisible();
    await expect(page.locator('.loc-approve')).toBeEnabled();
    answers.accept = true;
    await page.locator('.loc-approve').click();
    await expect.poll(() => dialogs).toEqual(['beforeunload:', 'beforeunload:']);
    await page.waitForURL('**/api/auth/login*');
    current = null;
  });

  /** Every answer to a request whose path ends with `tail`, as its status. */
  const statusesOf = (page, tail) => {
    const seen = [];
    page.on('response', (r) => {
      if (new URL(r.url()).pathname.endsWith(tail)) seen.push(r.status());
    });
    return seen;
  };

  test('an approval pressed before the move to sign-in, and sent after it from the line, asks nothing more (E2)', async ({
    page,
  }) => {
    await page.route('**/api/auth/login*', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Innskráning</title>' })
    );
    const { server, dialogs, answers } = await openUnit(page, { localized: true, review: true });
    await box(page).fill(OLDER);
    await SENDERS['"Vista allt"'](page);
    await landedAndAnswered(page, server, [OLDER]);
    await box(page).fill(NEWER); // unsaved: the leave question is asked
    const save = server.holdNext();
    await SENDERS['its own button'](page);
    await save.arrived;
    await page.locator('.loc-approve').click(); // waits in the unit's line behind the save
    await expireSignIn(page);
    const pending = statusesOf(page, '/pending-edits');
    answers.accept = false; // "stay"
    save.answer(401);
    await expect.poll(() => dialogs).toEqual(['beforeunload:']);
    // Control: the approval was sent after the move, and refused.
    await expect.poll(() => pending).toEqual([401]);
    await page.waitForTimeout(500);
    expect(dialogs).toEqual(['beforeunload:']);
  });

  test('a save pressed before the move to sign-in, and sent after it from the line, asks nothing more (E2)', async ({
    page,
  }) => {
    await page.route('**/api/auth/login*', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Innskráning</title>' })
    );
    const { server, dialogs, answers } = await openUnit(page, { localized: true });
    await box(page).fill(NEWER);
    const first = server.holdNext();
    await SENDERS['its own button'](page);
    await first.arrived;
    await box(page, OTHER).fill(NEWEST);
    await SENDERS['its own button'](page, OTHER); // waits in the unit's line behind the first
    await expireSignIn(page);
    const saves = statusesOf(page, '/save');
    answers.accept = false; // "stay"
    first.answer(401);
    await expect.poll(() => dialogs).toEqual(['beforeunload:']);
    // Control: the second save was sent after the move, and refused.
    await expect.poll(() => saves).toEqual([401, 401]);
    await page.waitForTimeout(500);
    expect(dialogs).toEqual(['beforeunload:']);
  });

  test('after "stay", an approval whose own POST is answered 401 asks again (E2, the approval)', async ({
    page,
  }) => {
    await page.route('**/api/auth/login*', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Innskráning</title>' })
    );
    const { server, dialogs, answers } = await openUnit(page, { localized: true, review: true });
    await box(page).fill(OLDER);
    await SENDERS['"Vista allt"'](page);
    await landedAndAnswered(page, server, [OLDER]);
    await box(page).fill(NEWER); // unsaved: the leave question is asked
    answers.accept = false; // "stay"
    const judging = server.holdNextJudge();
    await page.locator('.loc-approve').click();
    await judging.arrived;
    judging.answer(401);
    await expect.poll(() => dialogs).toEqual(['beforeunload:']);
    await expect(page.locator('#editor-container')).toBeVisible();
    answers.accept = true;
    const again = server.holdNextJudge();
    await page.locator('.loc-approve').click();
    await again.arrived;
    again.answer(401);
    await expect.poll(() => dialogs).toEqual(['beforeunload:', 'beforeunload:']);
    await page.waitForURL('**/api/auth/login*');
    current = null;
  });

  test('an expired sign-in, answered to text typed and saved: the page keeps the text and raises no alert (M3)', async ({
    page,
  }) => {
    // Sign-in is a stub on this origin, so the test can read what the page kept.
    await page.route('**/api/auth/login*', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Innskráning</title>' })
    );
    const { server, dialogs } = await openUnit(page, { localized: true });
    await box(page).fill(NEWER);
    const first = server.holdNext();
    await SENDERS['its own button'](page);
    await first.arrived;
    first.answer(401);
    await page.waitForURL('**/api/auth/login*');
    current = null;
    const kept = await page.evaluate(
      (t) => Object.keys(localStorage).filter((k) => (localStorage.getItem(k) || '').includes(t)),
      NEWER
    );
    expect(kept).not.toEqual([]);
    expect(dialogs.filter((d) => /^alert:/.test(d))).toEqual([]);
  });

  test('a no to "Til baka" leaves the next try as it was', async ({ page }) => {
    const { server, answers, questions } = await openUnit(page, { localized: true });
    const first = await sendAndHold(page, server, 'its own button');
    first.answer(500);
    await expect.poll(() => due(page, 'edTryAgain')).toEqual([1000]);
    answers.accept = false;
    await page.locator('#btn-back').click();
    await expect.poll(() => questions().length).toBe(1);
    await tryAgain(page);
    await landedAndAnswered(page, server, [OLDER]);
    await expect(statusText(page)).toHaveText(UI.save.allSaved);
  });
});

test.describe('loading the open unit again loses no unsaved text', () => {
  /** A conflict on `SEG`, accepted: the unit is being loaded again, and its data waits. */
  async function reloading(page, { prepare = async () => {}, text = OLDER } = {}) {
    const opened = await openUnit(page, { localized: true });
    opened.server.colleagueSaves(OTHER);
    await box(page).fill(text);
    const unit = opened.server.holdNextUnit();
    const save = opened.server.holdNext();
    await SENDERS['the autosave'](page);
    await save.arrived;
    await prepare();
    await row(page)
      .evaluate((r) => r.setAttribute('data-before', ''), undefined, { timeout: 1000 })
      .catch(() => {}); // a filter may hide it
    save.answer('ok');
    await unit.arrived;
    return { ...opened, unit };
  }
  /** The questions of the reload: the conflict, then the draft. */
  const BOTH = [`confirm:${UI.confirm.conflictReload}`, `confirm:${UI.confirm.draftRecovery(1)}`];

  for (const filter of ['title', 'modified', 'localized']) {
    test(`with the filter on "${filter}", the text comes back, whether its row is drawn or not`, async ({
      page,
    }) => {
      const { unit, questions } = await reloading(page, {
        prepare: async () => void (await page.locator('#filter-type').selectOption(filter)),
      });
      unit.answer('ok');
      await expect.poll(questions).toEqual(BOTH);
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
      expect(await storedDraft(page)).toBe(OLDER); // at once, not at the draft timer's next tick
      if (filter !== 'title') await expect(box(page)).toHaveValue(OLDER);
      await page.locator('#filter-type').selectOption('all');
      await expect(box(page)).toHaveValue(OLDER);
      await expect(row(page)).toHaveClass(/\bmodified\b/);
    });
  }

  test('text typed while it loads comes back too', async ({ page }) => {
    const { unit, questions } = await reloading(page);
    await box(page).fill(NEWER);
    unit.answer('ok');
    await expect.poll(questions).toEqual(BOTH);
    await expect(page.locator('[data-before]')).toHaveCount(0);
    await expect(box(page)).toHaveValue(NEWER);
    await expect(indicator(page)).toHaveText(UI.save.changed);
    await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
  });

  test('a row saved while it loads is not sent, and comes back unsaved', async ({ page }) => {
    const { server, unit, questions } = await reloading(page);
    await box(page).fill(NEWER);
    await SENDERS['its own button'](page);
    await settled(page);
    unit.answer('ok');
    await expect.poll(questions).toEqual(BOTH);
    await expect(page.locator('[data-before]')).toHaveCount(0);
    await expect(box(page)).toHaveValue(NEWER);
    await settled(page);
    expect(server.sentTexts()).toEqual([OLDER]);
    await SENDERS['its own button'](page);
    await landedAndAnswered(page, server, [NEWER]);
  });

  test('"Til baka" while it loads asks about the text, and the unit does not open by itself after a yes', async ({
    page,
  }) => {
    const { unit, questions } = await reloading(page);
    await page.locator('#btn-back').click();
    expect(questions().at(-1)).toBe(`confirm:${UI.confirm.leaveUnsaved}`);
    const answered = page.waitForResponse((r) => r.url().includes('/history'));
    unit.answer('ok');
    await answered;
    await settled(page);
    await expect(page.locator('#editor-container')).toBeHidden();
    await expect(page.locator('#modules-list')).toBeVisible();
    expect(questions()).toHaveLength(2);
    expect(await storedDraft(page)).toBeNull(); // the yes drops it
  });

  test('a load that fails leaves the text in its row, and the draft timer storing it', async ({
    page,
  }) => {
    const { unit, dialogs } = await reloading(page);
    await box(page).fill(NEWER);
    unit.answer(503);
    await expect.poll(() => dialogs.at(-1)).toContain(`alert:${UI.common.errorLoading}`);
    await expect(box(page)).toHaveValue(NEWER);
    await expect(page.locator('[data-before]')).toHaveCount(1); // the same rows
    expect(await draftedText(page)).toBe(NEWER);
  });

  test('the category of the unsaved text comes back with it', async ({ page }) => {
    const { server, unit, questions } = await reloading(page, {
      prepare: async () => void (await picker(page).selectOption('formatting')),
    });
    unit.answer('ok');
    await expect.poll(questions).toEqual(BOTH);
    await expect(page.locator('[data-before]')).toHaveCount(0);
    await expect(picker(page)).toHaveValue('formatting');
    await SENDERS['its own button'](page);
    await landedAndAnswered(page, server, [OLDER]);
    expect(server.sent.at(-1)?.segments[0].category).toBe('formatting');
  });

  test('a draft from another time is offered under a filter too', async ({ page }) => {
    const { server, questions } = await openUnit(page, { localized: true });
    await box(page).fill(OLDER);
    expect(await draftedText(page)).toBe(OLDER);
    await page.locator('#filter-type').selectOption('title');
    // @ts-ignore - the page's own global
    await page.evaluate((m) => window.edLoadModule(m), MODULE);
    expect(questions()).toEqual([`confirm:${UI.confirm.draftRecovery(1)}`]);
    await SENDERS['the autosave'](page);
    await landedAndAnswered(page, server, [OLDER]);
  });
});

test.describe('a version restore and an approval write the unit too', () => {
  /** Ask for version 1 of the open unit; its answer waits. */
  async function restore(page, server) {
    const held = server.holdNextRestore();
    await page.locator('#ed-btn-history').click();
    await page.locator('.vh-restore[data-version="1"]').click();
    return held;
  }

  test('a restore answered after another unit was opened leaves that unit alone', async ({
    page,
  }) => {
    const { server, questions } = await openUnit(page, { localized: true });
    const held = await restore(page, server);
    await held.arrived;
    await page.locator('#btn-back').dispatchEvent('click'); // the version list lies over it; Escape does the same
    await page.locator('#ed-chapter-select').dispatchEvent('change');
    await page
      .locator('#modules-list .module-item.clickable', { hasText: MODULE_2 })
      .dispatchEvent('click');
    await expect(row(page, SEG_2)).toBeAttached();
    await box(page, SEG_2).fill(NEWER);
    expect(await draftedText(page, SEG_2)).toBe(NEWER);
    const before = questions().length;

    held.answer();
    await expect(toasts(page, 'success')).toHaveCount(1);
    expect(await timesShown(page, 'success')).toEqual(['1']);
    await settled(page);
    await expect(box(page, SEG_2)).toHaveValue(NEWER);
    await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
    expect(await storedDraft(page, SEG_2)).toBe(NEWER);
    expect(server.opened).toEqual([MODULE, MODULE_2]);
    await SENDERS['the autosave'](page);
    await landedAndAnswered(page, server, [NEWER], SEG_2); // with its own file's time
    expect(questions()).toHaveLength(before);
  });

  test('a restore answered while the unit list shows opens nothing', async ({ page }) => {
    const { server } = await openUnit(page, { localized: true });
    const held = await restore(page, server);
    await held.arrived;
    await page.locator('#btn-back').dispatchEvent('click');
    held.answer();
    await expect(toasts(page, 'success')).toHaveCount(1);
    expect(await timesShown(page, 'success')).toEqual(['1']);
    await settled(page);
    await expect(page.locator('#editor-container')).toBeHidden();
    expect(server.opened).toEqual([MODULE]);
  });

  test('a restore waits for the save on its way, and the unit then shows the restored text', async ({
    page,
  }) => {
    const { server, questions } = await openUnit(page, { localized: true });
    const first = await sendAndHold(page, server, 'its own button');
    const held = await restore(page, server);
    held.answer();
    await settled(page);
    expect(server.landedTexts()).toEqual([]);
    first.answer('ok');
    await expect(box(page)).toHaveValue(RESTORED);
    expect(server.landedTexts()).toEqual([OLDER, RESTORED]);
    await expect(statusText(page)).toHaveText(UI.save.allSaved);
    expect(questions()).toHaveLength(1); // the restore's own

    await box(page).fill(NEWER);
    await SENDERS['its own button'](page);
    await landedAndAnswered(page, server, [OLDER, RESTORED, NEWER]);
    expect(questions()).toHaveLength(1);
  });

  test('text typed while a restore is on its way is kept; what was unsaved before it goes; no save of either is sent', async ({
    page,
  }) => {
    const { server, questions } = await openUnit(page, { localized: true });
    await box(page).fill(OLDER);
    const held = await restore(page, server);
    await held.arrived;
    await box(page, OTHER).fill(NEWER);
    await SENDERS['the autosave'](page);
    await settled(page);
    expect(server.sent).toEqual([]);
    held.answer();
    await expect(box(page)).toHaveValue(RESTORED);
    await expect(box(page, OTHER)).toHaveValue(NEWER);
    await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
    expect(questions().at(-1)).toBe(`confirm:${UI.confirm.draftRecovery(1)}`);
    await settled(page);
    expect(server.sent).toEqual([]);
  });

  test('text typed on in the same row while a restore is on its way is kept', async ({ page }) => {
    const { server, questions } = await openUnit(page, { localized: true });
    await box(page).fill(OLDER);
    const held = await restore(page, server);
    await held.arrived;
    await box(page).fill(NEWER);
    held.answer();
    await expect.poll(() => questions().at(-1)).toBe(`confirm:${UI.confirm.draftRecovery(1)}`);
    await expect(box(page, OTHER)).toHaveValue(RESTORED);
    await expect(box(page)).toHaveValue(NEWER);
    await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
  });

  test('what was unsaved before a restore goes, also when an older save of the row lands in between', async ({
    page,
  }) => {
    const { server, questions } = await openUnit(page, { localized: true });
    const first = await sendAndHold(page, server, 'its own button');
    await box(page).fill(NEWER);
    const held = await restore(page, server);
    first.answer('ok');
    await held.arrived;
    held.answer();
    await expect(box(page)).toHaveValue(RESTORED);
    await expect(statusText(page)).toHaveText(UI.save.allSaved);
    expect(questions()).toHaveLength(1); // the restore's own
  });

  test('the button of a restore that waits is off, and on again if the restore is refused', async ({
    page,
  }) => {
    const { server, dialogs } = await openUnit(page, { localized: true });
    const first = await sendAndHold(page, server, 'its own button');
    await page.route(`**${API}/${CHAPTER}/*/restore/*`, (route) =>
      route.fulfill({ status: 500, json: { error: 'stub' } })
    );
    await restore(page, server);
    const button = page.locator('.vh-restore[data-version="1"]');
    await expect(button).toBeDisabled();
    await expect(page.locator('.vh-restore[data-version="2"]')).toBeEnabled();
    first.answer('ok');
    await expect.poll(() => dialogs.at(-1)).toContain(`alert:${UI.common.errorPrefix}`);
    await expect(button).toBeEnabled();
  });

  test('two restores right after each other: the unit shows the last one', async ({ page }) => {
    const { server, questions } = await openUnit(page, { localized: true });
    const held = await restore(page, server);
    await held.arrived;
    await page.locator('.vh-restore[data-version="2"]').click();
    held.answer();
    await expect.poll(() => server.opened.length).toBe(3);
    await expect(toasts(page, 'success')).toHaveCount(2);
    expect(await timesShown(page, 'success')).toEqual(['1', '1']);
    await expect(box(page)).toHaveValue(RESTORED);
    const before = questions().length;
    await box(page).fill(NEWER);
    await SENDERS['its own button'](page);
    await landedAndAnswered(page, server, [RESTORED, RESTORED, NEWER]);
    expect(questions()).toHaveLength(before); // saved with the last restore's file time
  });

  test('the list of versions closes when its unit is left', async ({ page }) => {
    await openUnit(page, { localized: true });
    await page.locator('#ed-btn-history').click();
    await expect(page.locator('#ed-vh-overlay')).toBeVisible();
    await page.locator('#btn-back').dispatchEvent('click');
    await expect(page.locator('#ed-vh-overlay')).toBeHidden();
  });

  test('a save that waited for a restore whose unit cannot be loaded again is refused, and its text kept', async ({
    page,
  }) => {
    const { server, questions, dialogs } = await openUnit(page, { localized: true });
    const held = await restore(page, server);
    await held.arrived;
    await box(page, OTHER).fill(NEWER);
    await page.locator('#ed-vh-close').click();
    await SENDERS['its own button'](page, OTHER);
    const unit = server.holdNextUnit();
    held.answer();
    await unit.arrived;
    unit.answer(503);
    await expect
      .poll(() => dialogs)
      .toContainEqual(expect.stringContaining(UI.common.errorLoading));
    await expect.poll(() => questions().length).toBe(3); // the restore's, the conflict, the draft
    expect(server.landedTexts(OTHER)).toEqual([RESTORED]);
    await expect(box(page, OTHER)).toHaveValue(NEWER);
  });

  test('a restore is not sent once someone else has signed in while it waited (§C218)', async ({
    page,
  }) => {
    const { server } = await openUnit(page, { localized: true });
    const first = await sendAndHold(page, server, 'its own button');
    await page.locator('#ed-btn-history').click();
    await page.locator('.vh-restore[data-version="1"]').click();
    await signInAs(page, 1);
    const loadedAgain = page.waitForEvent('load');
    first.answer('ok');
    await loadedAgain;
    await settled(page);
    expect(server.landedTexts()).toEqual([OLDER]);
    await page.unroute('**/api/auth/me');
    current = null;
  });

  test('a restored unit that cannot be loaded again is not written over by the next save', async ({
    page,
  }) => {
    const { server, questions, dialogs } = await openUnit(page, { localized: true });
    const held = await restore(page, server);
    await held.arrived;
    const unit = server.holdNextUnit();
    held.answer();
    await unit.arrived;
    unit.answer(503);
    await expect.poll(() => dialogs.at(-1)).toContain(`alert:${UI.common.errorLoading}`);
    await box(page).fill(NEWER);
    await SENDERS['its own button'](page);
    await expect.poll(() => questions().length).toBe(3); // the restore's, the conflict, the draft
    expect(server.landedTexts()).toEqual([RESTORED]);
    await expect(box(page)).toHaveValue(NEWER);
  });

  test('nor is one that had no file when the page opened it: a colleague has made one since', async ({
    page,
  }) => {
    const { server, questions } = await openUnit(page);
    server.colleagueSaves(SEG);
    const held = await restore(page, server);
    await held.arrived;
    await page.locator('#ed-vh-close').click();
    await SENDERS['its own button'](page, OTHER); // a row as it is, waiting
    const unit = server.holdNextUnit();
    held.answer();
    await unit.arrived;
    unit.answer(503);
    await expect.poll(() => questions().length).toBe(2); // the restore's, the conflict
    await expect(box(page, OTHER)).toHaveValue(RESTORED);
    expect(server.landedTexts(OTHER)).toEqual([RESTORED]);
  });

  test('an approval waits for the save on its way: no conflict comes of it', async ({ page }) => {
    const { server, questions } = await openUnit(page, { localized: true, review: true });
    await box(page, OTHER).fill(OLDER);
    await SENDERS['"Vista allt"'](page); // the list of held edits is drawn after it
    await landedAndAnswered(page, server, [OLDER], OTHER);
    const first = await sendAndHold(page, server, 'its own button');
    await page.locator('.loc-approve').first().click();
    await settled(page);
    expect(server.held[OTHER]).toBeDefined();
    first.answer('ok');
    await expect.poll(() => server.held[OTHER]).toBeUndefined();
    expect(server.held[SEG].content).toBe(OLDER);
    await expect.poll(() => server.opened.length).toBe(2);
    expect(questions()).toEqual([]);
    current = null; // the page shows the file's text of a segment whose edit waits for review, as it did before
  });

  for (const action of ['approve', 'reject']) {
    const button = `.loc-${action}`;

    /** SEG has an edit that waits for review, with the text OLDER, and the list shows it. */
    async function listed(page) {
      const opened = await openUnit(page, { localized: true, review: true });
      await box(page).fill(OLDER);
      await SENDERS['"Vista allt"'](page);
      await landedAndAnswered(page, opened.server, [OLDER]);
      await expect(page.locator('#loc-pending-list')).toContainText(OLDER);
      return opened;
    }

    test(`${action}: the text the list shows is judged, and the unit is loaded again`, async ({
      page,
    }) => {
      const { server, dialogs } = await listed(page);
      await page.locator(button).click();
      await expect.poll(() => server.opened.length).toBe(2);
      expect(server.judged).toEqual([`${action}: ${OLDER}`]);
      await expect(box(page)).toHaveValue(action === 'approve' ? OLDER : SAVED);
      await expect(page.locator('#loc-pending-panel')).toBeHidden();
      expect(dialogs.filter((d) => d.startsWith('alert:'))).toEqual([]);
    });

    test(`${action}: a text that a later save brought is not judged, but shown`, async ({
      page,
    }) => {
      const { server } = await listed(page);
      const first = await sendAndHold(page, server, 'its own button', { text: NEWER });
      first.answer(500);
      await expect.poll(() => due(page, 'edTryAgain')).toEqual([1000]);
      await page.locator(button).click();
      await box(page).fill(NEWEST); // typed after the press; the next try takes it
      await tryAgain(page);
      await landedAndAnswered(page, server, [OLDER, NEWEST]);
      await expect(page.locator('#loc-pending-list')).toContainText(NEWEST);
      await expect(page.locator(button)).toBeEnabled();
      await settled(page);
      expect(server.judged).toEqual([]);
      expect(server.held[SEG].content).toBe(NEWEST);
      await expect(box(page)).toHaveValue(NEWEST);
      expect(server.opened).toEqual([MODULE]);
    });

    test(`${action}: nor is its list drawn in another unit, opened meanwhile`, async ({ page }) => {
      const { server } = await listed(page);
      const first = await sendAndHold(page, server, 'its own button', { text: NEWER });
      await page.locator(button).click();
      await leaveAndOpen(page, MODULE_2);
      await expect(page.locator('#loc-pending-panel')).toBeHidden();
      const asked = page.waitForResponse(`**/${MODULE}/pending-edits`);
      first.answer('ok');
      await asked;
      await settled(page);
      await expect(page.locator('#loc-pending-panel')).toBeHidden();
      expect(server.judged).toEqual([]);
      expect(server.held[SEG].content).toBe(NEWER);
    });

    test(`${action}: an edit of the unit that was left, its list still on the screen, is not judged`, async ({
      page,
    }) => {
      const { server, dialogs } = await listed(page);
      const list = deferred();
      let asked = 0;
      await page.route(`**${API}/${CHAPTER}/${MODULE_2}/pending-edits`, async (route) => {
        if (++asked === 1) await list.promise;
        return route.fallback();
      });
      await leaveAndOpen(page, MODULE_2);
      await page.locator(button).click();
      await expect.poll(() => asked).toBe(2);
      await expect(page.locator('#loc-pending-panel')).toBeHidden();
      await settled(page);
      expect(server.judged).toEqual([]);
      expect(server.held[SEG].content).toBe(OLDER);
      expect(dialogs.filter((d) => /^alert:/.test(d))).toEqual([]);
      list.resolve();
    });

    test(`${action}: a save that waits is not sent once someone else is signed in (§C218)`, async ({
      page,
    }) => {
      const { server, answers, questions } = await listed(page);
      const judging = server.holdNextJudge();
      await page.locator(button).click();
      await judging.arrived;
      await box(page, OTHER).fill(NEWER);
      await SENDERS['its own button'](page, OTHER);
      await signInAs(page, 1);
      answers.accept = false; // stays on the page that the browser is told to load again
      const before = questions().length;
      judging.answer('ok');
      await expect.poll(() => questions().slice(before)).toEqual(['beforeunload:']);
      await settled(page);
      expect(server.sentTexts(OTHER)).toEqual([]);
      await expect(statusText(page)).toHaveText(UI.save.unsaved(1));
      await page.unroute('**/api/auth/me');
      current = null; // the rows are those from before the press
    });

    test(`${action}: it is not sent once someone else has signed in while it waited (§C218)`, async ({
      page,
    }) => {
      const { server, questions } = await listed(page);
      const first = await sendAndHold(page, server, 'its own button', { segmentId: OTHER });
      await page.locator(button).click();
      await signInAs(page, 1);
      const before = questions().length;
      const loadedAgain = page.waitForEvent('load');
      first.answer('ok');
      await loadedAgain;
      await settled(page);
      expect(server.judged).toEqual([]);
      expect(server.held[SEG].content).toBe(OLDER);
      expect(questions().slice(before)).toEqual([]); // nothing is unsaved, so nothing holds the page back
      await page.unroute('**/api/auth/me');
      current = null;
    });

    test(`${action}: its buttons stay off once it is done, also if the unit cannot be loaded again`, async ({
      page,
    }) => {
      const { server, dialogs } = await listed(page);
      const unit = server.holdNextUnit();
      await page.locator(button).click();
      await unit.arrived;
      unit.answer(503);
      await expect.poll(() => dialogs.at(-1)).toContain(`alert:${UI.common.errorLoading}`);
      await settled(page);
      for (const b of ['.loc-approve', '.loc-reject']) await expect(page.locator(b)).toBeDisabled();
      current = null; // the page still shows the list as it was
    });

    test(`${action}: an edit that someone else has settled meanwhile is said to be, and leaves the list`, async ({
      page,
    }) => {
      const { server, dialogs } = await listed(page);
      server.colleagueApproves(SEG);
      await page.locator(button).click();
      await expect.poll(() => dialogs.at(-1)).toBe(`alert:${UI.common.errorPrefix}${SETTLED}`);
      expect(server.judged).toEqual([]);
      await expect(page.locator('#loc-pending-panel')).toBeHidden();
    });

    test(`${action}: its buttons are off in a list drawn again before its answer, and on again if it is refused`, async ({
      page,
    }) => {
      const { server, dialogs } = await listed(page);
      const bulk = await sendAndHold(page, server, '"Vista allt"', { segmentId: OTHER });
      const judging = server.holdNextJudge();
      await page.locator(button).click();
      bulk.answer('ok');
      await judging.arrived;
      const rowOf = (text) => page.locator('.loc-pending-row', { hasText: text });
      await expect(rowOf(OTHER)).toBeVisible(); // the list is drawn again after "Vista allt"
      for (const b of ['.loc-approve', '.loc-reject']) {
        await expect(rowOf(SEG).locator(b)).toBeDisabled();
        await expect(rowOf(OTHER).locator(b)).toBeEnabled();
      }
      judging.answer(500);
      await expect.poll(() => dialogs.at(-1)).toBe(`alert:${UI.common.errorPrefix}stub`);
      for (const b of ['.loc-approve', '.loc-reject'])
        await expect(rowOf(SEG).locator(b)).toBeEnabled();
    });

    test(`${action}: the browser asks before the tab is closed while it is not done, and not after`, async ({
      page,
    }) => {
      const { server, answers, questions } = await listed(page);
      const judging = server.holdNextJudge();
      await page.locator(button).click();
      await judging.arrived;
      answers.accept = false;
      const before = questions().length;
      await page.close({ runBeforeUnload: true });
      await expect.poll(() => questions().slice(before)).toEqual(['beforeunload:']);
      const unit = server.holdNextUnit();
      judging.answer('ok');
      await unit.arrived; // done; the unit is only loaded again
      await page.close({ runBeforeUnload: true });
      await expect.poll(() => page.isClosed()).toBe(true);
      current = null;
      expect(questions()).toHaveLength(before + 1);
    });

    test(`${action}: both buttons are off while it waits, and on again if it is refused`, async ({
      page,
    }) => {
      const { server, dialogs } = await listed(page);
      const first = await sendAndHold(page, server, 'its own button', { segmentId: OTHER });
      await page.route('**/api/localization-editor/loc-edit/*/*', (route) =>
        route.fulfill({ status: 500, json: { error: 'stub' } })
      );
      await page.locator(button).click();
      for (const b of ['.loc-approve', '.loc-reject']) await expect(page.locator(b)).toBeDisabled();
      first.answer('ok');
      await expect.poll(() => dialogs.at(-1)).toContain(`alert:${UI.common.errorPrefix}`);
      for (const b of ['.loc-approve', '.loc-reject']) await expect(page.locator(b)).toBeEnabled();
    });
  }

  test('two approvals right after each other: the next save is no conflict', async ({ page }) => {
    const { server, questions } = await openUnit(page, { localized: true, review: true });
    await box(page).fill(OLDER);
    await box(page, OTHER).fill(OLDER);
    await SENDERS['"Vista allt"'](page);
    await landedAndAnswered(page, server, [OLDER]);
    await expect(page.locator('.loc-approve')).toHaveCount(2);
    await page.evaluate(() =>
      document
        .querySelectorAll('.loc-approve')
        .forEach((b) => /** @type {HTMLElement} */ (b).click())
    );
    await expect.poll(() => Object.keys(server.held)).toEqual([]);
    await expect.poll(() => server.opened.length).toBe(3);
    await expect(box(page)).toHaveValue(OLDER);
    await expect(box(page, OTHER)).toHaveValue(OLDER);
    await box(page).fill(NEWER);
    await SENDERS['its own button'](page);
    await expect.poll(() => server.held[SEG]?.content).toBe(NEWER);
    expect(questions()).toEqual([]);
  });

  test('an approval answered after another unit was opened leaves that unit alone', async ({
    page,
  }) => {
    const { server, questions } = await openUnit(page, { localized: true, review: true });
    await box(page, OTHER).fill(OLDER);
    await SENDERS['"Vista allt"'](page);
    await landedAndAnswered(page, server, [OLDER], OTHER);
    const first = await sendAndHold(page, server, 'its own button');
    await page.locator('.loc-approve').first().click();
    await leaveAndOpen(page, MODULE_2);
    await box(page, SEG_2).fill(NEWER);
    const before = questions().length;
    first.answer('ok');
    await expect.poll(() => server.held[OTHER]).toBeUndefined();
    await settled(page);
    await expect(box(page, SEG_2)).toHaveValue(NEWER);
    expect(server.opened).toEqual([MODULE, MODULE_2]);
    expect(questions()).toHaveLength(before);
  });
});
