/**
 * §C218: the localization editor asks who is signed in NOW (userStorage.signedInNow()), as the segment editor does
 * (segmentEditorSignedInNow.test.js), because the id userStorage memoised at load can be stale (someone else signed in
 * since, in this tab or another):
 *
 * - when it opens a unit (edOpen, which edLoadModule and edReload run): nobody known at all → sign-in; someone else or
 *   nobody now → reload before anything opens; could not ask → open nothing (ruling R12c): it throws into edOpen's own
 *   catch before the unit is fetched, so nothing is claimed, rendered or restored, and no timer starts. A pane that is
 *   open stays as it was until all of the unit has arrived, its unsaved changes and its timers included;
 * - when the turn of an approval, a rejection or a version restore comes, just before it is sent (edStillSignedIn, which
 *   edOpen asks through too): someone else or nobody → reload, and nothing that waits in the line is sent;
 * - when a page is restored from the back-forward cache (a `pageshow` listener): someone else or nobody → reload.
 *
 * The listener runs here on its own source, sliced out of localization-editor.js. No E2E can reach it: this repo's
 * Playwright Chromium never restores a page from the back-forward cache (measured 2026-12-12 for the segment editor;
 * see segmentEditorSignedInNow.test.js).
 *
 * The open's behaviour is in server/e2e: localization-drafts-per-person.spec.js, and for a unit that is loaded again
 * localization-save-overlap.spec.js. `npm test` runs neither. The pins below hold its order; its lines from the sign-in
 * check to the unit's fetch, and those that replace the open unit, also run here on their own source.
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

const signedInChangedSrc = () => between('function signedInChanged(', 'function edInTurn(');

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
  const fn = code(between('async function edOpen(', 'async function edFetchCategories('));
  // Bounded at both ends: from the function's start to its outer catch, so nothing after the catch satisfies a pin.
  const tryPart = fn.slice(0, fn.indexOf('} catch (err) {'));
  const ASK = 'if (!(await edStillSignedIn())) return;';

  it('edOpen has one outer catch, and its try holds the whole open', () => {
    expect([fn.indexOf('try {') > -1, fn.split('} catch (err) {').length - 1]).toEqual([true, 1]);
  });
  it('it learns the id, goes to sign-in on none, then asks, and on a change returns, before the fetch', () => {
    const tryAt = tryPart.indexOf('try {');
    const ready = tryPart.search(
      /if \(\(await userStorage\.ready\(\)\) === null\) \{\s*window\.location\.href =\s*'\/api\/auth\/login\?redirect=' \+\s*encodeURIComponent\(window\.location\.pathname \+ window\.location\.search\);\s*return;\s*\}/
    );
    const ask = tryPart.indexOf(ASK);
    const fetchUnit = tryPart.indexOf('var data = await fetchJson(');
    expect([tryAt > -1, ready > tryAt, ask > ready, fetchUnit > ask]).toEqual([
      true,
      true,
      true,
      true,
    ]);
  });
  it('an approval, a rejection and a version restore ask just before they are sent', () => {
    const sends = [
      "await fetchJson(ED_API_BASE + '/loc-edit/'",
      'await fetchJson(`${unit.url}/restore/',
    ];
    const before = sends.map((send) => {
      const at = code(src).indexOf(send);
      return code(src).slice(0, at).trimEnd().split('\n').slice(-2).join('\n');
    });
    expect(before.map((lines) => lines.includes(ASK))).toEqual([true, true]);
  });
  it('nothing of the open unit changes until all of the new one has arrived, and then in one step', () => {
    // So text typed meanwhile is kept, and a load that fails, or that "Til baka" or a newer open ends, loses nothing.
    const arrived = tryPart.indexOf('if (edOpening !== opening) return;');
    const before = tryPart.slice(0, arrived);
    const after = tryPart.slice(arrived);
    const steps = [
      'edSaveDraft();',
      'edCurrentModuleId = moduleId;',
      'edModuleData = data;',
      'edPendingChanges = {};',
      'edSelectedCategories = {};',
      'edUnit = {',
      'tabGuard.claim(',
      'edRestoreDraft();',
      'edStartDraftTimer();',
    ];
    expect({
      unitFetched: before.includes('var data = await fetchJson('),
      before: steps.filter((s) => before.includes(s)),
      after: steps.filter((s) => after.includes(s)),
      waitsAfter: /\bawait\b/.test(after),
    }).toEqual({ unitFetched: true, before: [], after: steps, waitsAfter: false });
  });
  it('the loading spinner is shown as the click lands, before the open waits for its turn', () => {
    // The spinner replaces the module list: it is what keeps a second click from starting a second open.
    const load = code(between('function edLoadModule(', 'function edReload('));
    const begin = load.indexOf('var opening = edBeginOpening();');
    expect([
      begin > -1,
      load.indexOf('edInTurn(') > begin,
      /\basync\b|\bawait\b/.test(load),
      code(between('function edBeginOpening(', 'async function edOpen(')).includes(
        'UI.common.loadingModule'
      ),
    ]).toEqual([true, true, false, true]);
  });
  it('the draft restore is unconditional, as before §C218', () => {
    expect(tryPart.match(/[^\n]*edRestoreDraft\(\);/g)).toEqual(['      edRestoreDraft();']);
  });
  it('a version restore empties what was pending before it clears the drafts and reloads the unit', () => {
    // The reload empties them only when the unit has arrived; the draft timer ticking meanwhile would write the
    // pre-restore text back, and the reload would offer it (measured on a mutant without this line).
    const restore = code(
      between('async function edRestoreToVersion(', "document.getElementById('ed-btn-history')")
    );
    const empty = restore.indexOf('delete edPendingChanges[segmentId];');
    const clear = restore.indexOf('edClearDraft();');
    const reload = restore.indexOf('await edReload();');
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

describe("edOpen's questions before the unit is fetched, and its replacing of the open unit, run on their own source", () => {
  const UI = new Function(
    `${readFileSync(join(serverDir, 'public', 'js', 'ui-strings.js'), 'utf-8')}; return UI;`
  )();

  /**
   * edOpen's lines from the sign-in check up to (not including) the unit's fetch, run with a stand-in userStorage (the
   * page learned `learned`; asked now, it answers `now`), a stand-in window whose reload and sign-in redirect are
   * recorded, and an open pane's state (unit m1, `pending` changes). 'fetch' means it would go on to fetch the unit.
   * With `arrived`, the unit has then come, and the lines that replace the open one by it run too. The open asks for
   * unit `moduleId` (m2 unless a test reloads m1). Every draft written (edSaveDraft: the unit and the pending changes
   * it would store) is recorded. The open unit has one row waiting to be saved, one being saved and one approval that is
   * not done: `line` is [its stops, those that wait, those being sent, the approvals].
   */
  async function openAsks({
    learned = '1',
    now,
    moduleId = 'm2',
    pending = { seg: { content: 'typed', category: '' } },
    arrived = false,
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
      'arrived',
      `${signedInChangedSrc()}
       var edCurrentModuleId = 'm1';
       var edPendingChanges = pendingAtOpen;
       var edSelectedCategories = { seg: 'formatting' };
       var edModuleData, edLastModified, edSegmentCategories, edUnsettledTexts;
       var edUnit = { url: '/m1', stops: 0, waiting: new Set(['row']), sending: ['row'] };
       var edJudging = new Set(['1']);
       var edOpening = {};
       var drafts = [];
       function edSaveDraft() {
         drafts.push({ module: edCurrentModuleId, changes: JSON.parse(JSON.stringify(edPendingChanges)) });
       }
       async function open() {
         ${between('if ((await userStorage.ready()) === null) {', 'var data = await fetchJson(')}
         if (!arrived) return 'fetch';
         var opening = edOpening, url = '/' + moduleId, data = { lastModified: 7 }, categories = {};
         ${between('if (edOpening !== opening) return;', 'edResetBulk();')}
         return 'replaced';
       }
       return {
         open: open,
         state: function () {
           return {
             module: edCurrentModuleId,
             pending: Object.keys(edPendingChanges),
             categories: Object.keys(edSelectedCategories),
             drafts: drafts,
             line: [edUnit.stops, edUnit.waiting.size, edUnit.sending.length, edJudging.size],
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
      pending,
      arrived
    );
    let outcome;
    try {
      outcome = await page.open();
    } catch (e) {
      outcome = { threw: e.message };
    }
    return { outcome, calls, state: page.state() };
  }

  // The open pane as it was: its unit, its pending change, and no draft written by the open.
  const untouched = {
    module: 'm1',
    pending: ['seg'],
    categories: ['seg'],
    drafts: [],
    line: [0, 1, 1, 1],
  };
  // The same, and nothing that waited in its line is sent.
  const ended = { ...untouched, line: [1, 0, 0, 0] };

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
  it('someone else: it reloads and returns before the fetch, leaves the open pane as it was, and ends what waits', async () => {
    expect(await openAsks({ now: '2' })).toEqual({
      outcome: undefined,
      calls: { asked: 1, reloads: 1, href: null },
      state: ended,
    });
  });
  it('nobody now: it reloads and returns before the fetch, leaves the open pane as it was, and ends what waits', async () => {
    expect(await openAsks({ now: null })).toEqual({
      outcome: undefined,
      calls: { asked: 1, reloads: 1, href: null },
      state: ended,
    });
  });
  it('the same person (control): it goes on to fetch the unit, and the open pane is still as it was', async () => {
    expect(await openAsks({ now: '1' })).toEqual({
      outcome: 'fetch',
      calls: { asked: 1, reloads: 0, href: null },
      state: untouched,
    });
  });

  // PRE-LOC-1 + LOSS-F2: a reload of the unit that is open first stores its pending text (typed while the unit was
  // being fetched, too) as this tab's draft, which the restore then offers; only then are the changes emptied.
  it('when the open unit has arrived again, its pending text is stored as the draft before the changes are emptied', async () => {
    expect(await openAsks({ now: '1', moduleId: 'm1', arrived: true })).toEqual({
      outcome: 'replaced',
      calls: { asked: 1, reloads: 0, href: null },
      state: {
        module: 'm1',
        pending: [],
        categories: [],
        drafts: [{ module: 'm1', changes: { seg: { content: 'typed', category: '' } } }],
        line: [0, 0, 0, 1],
      },
    });
  });
  it('control: with nothing pending it writes no draft (an empty save would remove it)', async () => {
    expect(await openAsks({ now: '1', moduleId: 'm1', pending: {}, arrived: true })).toEqual({
      outcome: 'replaced',
      calls: { asked: 1, reloads: 0, href: null },
      state: { module: 'm1', pending: [], categories: [], drafts: [], line: [0, 0, 0, 1] },
    });
  });
  it('control: another unit takes nothing of the one before it', async () => {
    expect(await openAsks({ now: '1', arrived: true })).toEqual({
      outcome: 'replaced',
      calls: { asked: 1, reloads: 0, href: null },
      state: { module: 'm2', pending: [], categories: [], drafts: [], line: [0, 0, 0, 1] },
    });
  });
});
