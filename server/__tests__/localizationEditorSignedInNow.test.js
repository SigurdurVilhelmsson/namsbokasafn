/**
 * §C218: the localization editor asks who is signed in NOW (userStorage.signedInNow()) in two places, as the segment
 * editor does (segmentEditorSignedInNow.test.js), because the id userStorage memoised at load can be stale (someone
 * else signed in since, in this tab or another):
 *
 * - when it opens a unit (edLoadModule): nobody known at all → sign-in; someone else or nobody now → reload before
 *   anything opens; could not ask → open nothing (ruling R12c): it throws into edLoadModule's own catch before the unit
 *   is fetched and before the open touches the pending changes, so nothing is claimed, rendered or restored, no timer
 *   starts, and the unsaved changes of a pane that is open stay as they were;
 * - when a page is restored from the back-forward cache (a `pageshow` listener): someone else or nobody → reload.
 *
 * The listener runs here on its own source, sliced out of localization-editor.js. No E2E can reach it: this repo's
 * Playwright Chromium never restores a page from the back-forward cache (measured 2026-12-12 for the segment editor;
 * see segmentEditorSignedInNow.test.js).
 *
 * edLoadModule's behaviour is server/e2e/localization-drafts-per-person.spec.js's, which `npm test` does not run. The
 * pins below hold its order, and its lines from the sign-in check to the unit's fetch also run here on their own source.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const serverDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(serverDir, 'public', 'js', 'localization-editor.js'), 'utf-8');

/** The source from `from` up to (not including) `to`, which must follow it. */
function between(from, to) {
  const start = src.indexOf(from);
  expect(start).toBeGreaterThan(-1);
  const end = src.indexOf(to, start);
  expect(end).toBeGreaterThan(start);
  return src.slice(start, end);
}

/** Whole-line `//` comments removed, so the pins judge code, not the prose explaining it. */
const code = (text) =>
  text
    .split('\n')
    .filter((l) => !/^\s*\/\//.test(l))
    .join('\n');

const signedInChangedSrc = () =>
  between('function signedInChanged(', 'async function edLoadModule(');

/**
 * The pageshow listener, built from its own source with a stand-in userStorage (the page learned `learned`; asked now,
 * it answers `now`) and a stand-in window whose reload is counted.
 */
function restoredPage({ learned, now }) {
  const calls = { asked: 0, reloads: 0 };
  const userStorage = {
    userId: () => learned,
    signedInNow: async () => {
      calls.asked++;
      return now;
    },
  };
  const win = {
    location: {
      reload: () => {
        calls.reloads++;
      },
    },
  };
  const listener = new Function(
    'userStorage',
    'window',
    `${signedInChangedSrc()}
     ${between('function askAgainOnRestore(', "window.addEventListener('pageshow', askAgainOnRestore);")}
     return askAgainOnRestore;`
  )(userStorage, win);
  return { listener, calls };
}

describe('a page restored from the back-forward cache asks again who is signed in', () => {
  it('someone else signed in: it reloads', async () => {
    const { listener, calls } = restoredPage({ learned: '1', now: '2' });
    await listener({ persisted: true });
    expect(calls).toEqual({ asked: 1, reloads: 1 });
  });
  it('nobody signed in: it reloads (the reloaded page goes to sign-in when it opens a unit)', async () => {
    const { listener, calls } = restoredPage({ learned: '1', now: null });
    await listener({ persisted: true });
    expect(calls).toEqual({ asked: 1, reloads: 1 });
  });
  it('the same person: it asks, and stays', async () => {
    const { listener, calls } = restoredPage({ learned: '1', now: '1' });
    await listener({ persisted: true });
    expect(calls).toEqual({ asked: 1, reloads: 0 });
  });
  it('it could not ask: it stays', async () => {
    const { listener, calls } = restoredPage({ learned: '1', now: undefined });
    await listener({ persisted: true });
    expect(calls).toEqual({ asked: 1, reloads: 0 });
  });
  it('an ordinary load (not from the cache): it does not ask', async () => {
    const { listener, calls } = restoredPage({ learned: '1', now: '2' });
    await listener({ persisted: false });
    expect(calls).toEqual({ asked: 0, reloads: 0 });
  });
  it('a page that never learned anyone: it does not ask', async () => {
    const { listener, calls } = restoredPage({ learned: null, now: '2' });
    await listener({ persisted: true });
    expect(calls).toEqual({ asked: 0, reloads: 0 });
  });
  it('the listener is registered for pageshow, once', () => {
    const registrations = code(src).match(/addEventListener\('pageshow',[^)]*\)/g);
    expect(registrations).toEqual(["addEventListener('pageshow', askAgainOnRestore)"]);
  });
});

describe('opening a unit asks who is signed in now, before anything opens (order pins)', () => {
  const fn = code(between('async function edLoadModule(', 'function edRenderModule('));
  // Bounded at both ends: from the function's start to its outer catch, so nothing after the catch satisfies a pin.
  const tryPart = fn.slice(0, fn.indexOf('} catch (err) {'));
  const unknownAt = () => tryPart.search(/if \(now === undefined\) throw new Error\(/);

  it('edLoadModule has one outer catch, and its try holds the whole open', () => {
    expect([fn.indexOf('try {') > -1, fn.split('} catch (err) {').length - 1]).toEqual([true, 1]);
  });
  it('it learns the id, goes to sign-in on none, then asks, and on a change reloads and returns, before the fetch', () => {
    const tryAt = tryPart.indexOf('try {');
    const ready = tryPart.search(
      /if \(\(await userStorage\.ready\(\)\) === null\) \{\s*window\.location\.href =\s*'\/api\/auth\/login\?redirect=' \+\s*encodeURIComponent\(window\.location\.pathname \+ window\.location\.search\);\s*return;\s*\}/
    );
    const ask = tryPart.search(
      /var now = await userStorage\.signedInNow\(\);\s*if \(signedInChanged\(now\)\) \{\s*window\.location\.reload\(\);\s*return;\s*\}/
    );
    const fetchUnit = tryPart.indexOf('edModuleData = await fetchJson(');
    expect([tryAt > -1, ready > tryAt, ask > ready, fetchUnit > ask]).toEqual([
      true,
      true,
      true,
      true,
    ]);
  });
  it('could not ask: it throws into the catch before the unit is fetched', () => {
    const ask = tryPart.indexOf('var now = await userStorage.signedInNow();');
    const fetchUnit = tryPart.indexOf('edModuleData = await fetchJson(');
    expect([ask > -1, unknownAt() > ask, fetchUnit > unknownAt()]).toEqual([true, true, true]);
  });
  it('the open changes no state, claims nothing, restores nothing and starts no timer before the throw', () => {
    // A reload of an open pane (after a conflict, a review action or a version restore) that could not ask leaves the
    // pane as it was: its pending changes stay, so the running draft timer keeps storing them.
    const after = [
      'edCurrentModuleId = moduleId;',
      'edPendingChanges = {};',
      'edSelectedCategories = {};',
      'tabGuard.claim(',
      'edRestoreDraft();',
      'edStartDraftTimer();',
    ].map((call) => [call, tryPart.indexOf(call) > unknownAt()]);
    expect([unknownAt() > -1, after]).toEqual([
      true,
      [
        ['edCurrentModuleId = moduleId;', true],
        ['edPendingChanges = {};', true],
        ['edSelectedCategories = {};', true],
        ['tabGuard.claim(', true],
        ['edRestoreDraft();', true],
        ['edStartDraftTimer();', true],
      ],
    ]);
  });
  it('the loading spinner is shown before the first question, as the click lands', () => {
    // The spinner replaces the module list: it is what keeps a second click from starting a second open.
    const spinner = fn.indexOf('UI.common.loadingModule');
    expect([spinner > -1, spinner < fn.indexOf('await ')]).toEqual([true, true]);
  });
  it('the draft restore is unconditional, as before §C218', () => {
    expect(tryPart.match(/[^\n]*edRestoreDraft\(\);/g)).toEqual(['      edRestoreDraft();']);
  });
  it('a version restore empties the pending changes before it clears the drafts and reloads the unit', () => {
    // edLoadModule now empties them only after its questions; the draft timer ticking meanwhile would write the
    // pre-restore text back, and the reload would offer it (measured on a mutant without this line).
    const restore = code(
      between('async function edRestoreToVersion(', "document.getElementById('ed-btn-history')")
    );
    const empty = restore.indexOf('edPendingChanges = {};');
    const clear = restore.indexOf('edClearDraft();');
    const reload = restore.indexOf('await edLoadModule(edCurrentModuleId);');
    expect([empty > -1, clear > empty, reload > clear]).toEqual([true, true, true]);
  });
  it('signedInChanged: someone else or nobody is a change; the same person or no answer is not', () => {
    const changed = new Function('userStorage', `${signedInChangedSrc()} return signedInChanged;`)({
      userId: () => '1',
    });
    expect([changed('2'), changed(null), changed('1'), changed(undefined)]).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });
});

describe("edLoadModule's questions before the unit is fetched, run on their own source", () => {
  const UI = new Function(
    `${readFileSync(join(serverDir, 'public', 'js', 'ui-strings.js'), 'utf-8')}; return UI;`
  )();

  /**
   * edLoadModule's lines from the sign-in check up to (not including) the unit's fetch, run with a stand-in
   * userStorage (the page learned `learned`; asked now, it answers `now`), a stand-in window whose reload and sign-in
   * redirect are recorded, and an open pane's state (unit m1, `pending` changes, its draft timer running). The open
   * asks for unit `moduleId` (m2 unless a test reloads m1). 'fetch' means it would go on to fetch the unit. The draft
   * timer's stop and every draft written (edSaveDraft: the unit and the pending changes it would store) are recorded.
   */
  async function openAsks({
    learned = '1',
    now,
    moduleId = 'm2',
    pending = { seg: { content: 'typed', category: '' } },
  }) {
    const calls = { asked: 0, reloads: 0, href: null };
    const win = {
      location: {
        pathname: '/localization',
        search: '?x=1',
        reload: () => {
          calls.reloads++;
        },
        set href(v) {
          calls.href = v;
        },
      },
    };
    const page = new Function(
      'userStorage',
      'window',
      'UI',
      'moduleId',
      'pendingAtOpen',
      `${signedInChangedSrc()}
       var edCurrentModuleId = 'm1';
       var edPendingChanges = pendingAtOpen;
       var edSelectedCategories = { seg: 'formatting' };
       var edDraftTimer = 'draft-timer';
       var drafts = [];
       function clearInterval(timer) {
         if (timer === edDraftTimer) edDraftTimer = 'stopped';
       }
       function edSaveDraft() {
         drafts.push({ module: edCurrentModuleId, changes: JSON.parse(JSON.stringify(edPendingChanges)) });
       }
       async function open() {
         ${between('if ((await userStorage.ready()) === null) {', 'edModuleData = await fetchJson(')}
         return 'fetch';
       }
       return {
         open: open,
         state: function () {
           return {
             module: edCurrentModuleId,
             pending: Object.keys(edPendingChanges),
             categories: Object.keys(edSelectedCategories),
             timer: edDraftTimer === null ? 'stopped' : edDraftTimer,
             drafts: drafts,
           };
         },
       };`
    )(
      {
        ready: async () => learned,
        userId: () => learned,
        signedInNow: async () => {
          calls.asked++;
          return now;
        },
      },
      win,
      UI,
      moduleId,
      pending
    );
    let outcome;
    try {
      outcome = await page.open();
    } catch (e) {
      outcome = { threw: e.message };
    }
    return { outcome, calls, state: page.state() };
  }

  // The open pane as it was: its unit, its pending change, its draft timer running, and no draft written by the open.
  const untouched = {
    module: 'm1',
    pending: ['seg'],
    categories: ['seg'],
    timer: 'draft-timer',
    drafts: [],
  };

  it('nobody known at all: it goes to sign-in, with the way back, and asks nothing more', async () => {
    expect(await openAsks({ learned: null, now: '1' })).toEqual({
      outcome: undefined,
      calls: {
        asked: 0,
        reloads: 0,
        href: '/api/auth/login?redirect=' + encodeURIComponent('/localization?x=1'),
      },
      state: untouched,
    });
  });
  it('could not ask: it throws, with an existing string as its cause, and leaves the open pane as it was', async () => {
    expect(UI.pipeline.connectionLost).toMatch(/\S/);
    expect(await openAsks({ now: undefined })).toEqual({
      outcome: { threw: UI.pipeline.connectionLost },
      calls: { asked: 1, reloads: 0, href: null },
      state: untouched,
    });
  });
  it('someone else: it reloads and returns before the fetch, and leaves the open pane as it was', async () => {
    expect(await openAsks({ now: '2' })).toEqual({
      outcome: undefined,
      calls: { asked: 1, reloads: 1, href: null },
      state: untouched,
    });
  });
  it('nobody now: it reloads and returns before the fetch, and leaves the open pane as it was', async () => {
    expect(await openAsks({ now: null })).toEqual({
      outcome: undefined,
      calls: { asked: 1, reloads: 1, href: null },
      state: untouched,
    });
  });
  it('the same person (control): it goes on to fetch the unit, which it now holds with nothing pending', async () => {
    expect(await openAsks({ now: '1' })).toEqual({
      outcome: 'fetch',
      calls: { asked: 1, reloads: 0, href: null },
      state: { module: 'm2', pending: [], categories: [], timer: 'stopped', drafts: [] },
    });
  });

  // PRE-LOC-1 + LOSS-F2: an open that goes ahead stops the draft timer before it empties the pending changes, so no
  // tick during the fetches can remove this tab's draft; and a reload of the unit that is open first stores its
  // pending text (typed while the questions waited, too) as this tab's draft, which the restore then offers.
  it('a reload of the open unit stores its pending text as the draft, stops the timer, then empties the changes', async () => {
    expect(await openAsks({ now: '1', moduleId: 'm1' })).toEqual({
      outcome: 'fetch',
      calls: { asked: 1, reloads: 0, href: null },
      state: {
        module: 'm1',
        pending: [],
        categories: [],
        timer: 'stopped',
        drafts: [{ module: 'm1', changes: { seg: { content: 'typed', category: '' } } }],
      },
    });
  });
  it('control: a reload of the open unit with nothing pending writes no draft (an empty save would remove it)', async () => {
    expect(await openAsks({ now: '1', moduleId: 'm1', pending: {} })).toEqual({
      outcome: 'fetch',
      calls: { asked: 1, reloads: 0, href: null },
      state: { module: 'm1', pending: [], categories: [], timer: 'stopped', drafts: [] },
    });
  });
});
