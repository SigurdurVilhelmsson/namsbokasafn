/**
 * §C218: the segment editor asks who is signed in NOW (userStorage.signedInNow()) in two places, because the id
 * userStorage memoised at load can be stale (someone else signed in since, in this tab or another):
 *
 * - when it opens a unit (loadModule): someone else or nobody → reload before anything opens; could not ask → open
 *   nothing (ruling R12c): it throws into loadModule's own catch before the unit is fetched. Either way this open
 *   itself fetches, claims, renders and restores nothing and starts no timer. A draft can still be written or deleted
 *   on its way, as on main: opened over an open unit, loadModule first leaves that unit (confirmLeaveUnit, clearDraft,
 *   leaveModule), and a reload fires the page's beforeunload, whose saveDraft stores the open pane's text;
 * - when a page is restored from the back-forward cache (a `pageshow` listener): someone else or nobody → reload.
 *
 * The listener runs here on its own source, sliced out of segment-editor.js. No E2E can reach it: in this repo's
 * Playwright, Chromium never restores a page from the back-forward cache. Measured 2026-12-12 on the editor page:
 * `persisted` stayed false with Playwright's own launch flags (Chromium names BackForwardCacheDisabledByCommandLine)
 * and also with --disable-back-forward-cache removed (BackForwardCacheDisabledForDelegate).
 *
 * loadModule's behaviour is server/e2e/drafts-per-person.spec.js's, which `npm test` does not run. The pins below hold
 * its order, and its lines from the ask to the unit's fetch also run here on their own source.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const serverDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(serverDir, 'public', 'js', 'segment-editor.js'), 'utf-8');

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
    `${between('function signedInChanged(', 'async function loadModule(')}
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
  it('nobody signed in: it reloads (the reloaded page goes to sign-in)', async () => {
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
  const load = code(between('async function loadModule(', 'async function loadTermData('));
  // Bounded at the catch, as the localization twin's tryPart is (TV-1): the catch and the finally come after the throw
  // too, so a call moved there would satisfy "after the throw" on the whole function.
  const tryPart = load.slice(0, load.indexOf('} catch (err) {'));

  it('it asks after learning the id and before fetching the unit, and on a change reloads and returns', () => {
    const ready = load.indexOf('await userStorage.ready()');
    const ask = load.search(
      /const now = await userStorage\.signedInNow\(\);\s*if \(signedInChanged\(now\)\) \{\s*window\.location\.reload\(\);\s*return;\s*\}/
    );
    const fetchUnit = load.indexOf('moduleData = await fetchJson(');
    expect([ready > -1, ask > ready, fetchUnit > ask]).toEqual([true, true, true]);
  });
  it('could not ask: it throws into the catch before the unit is fetched', () => {
    const ask = load.indexOf('const now = await userStorage.signedInNow();');
    const unknown = load.search(/if \(now === undefined\) throw new Error\(/);
    const fetchUnit = load.indexOf('moduleData = await fetchJson(');
    const tryAt = load.indexOf('try {');
    const catchAt = load.indexOf('} catch (err) {');
    expect([
      tryAt > -1,
      ask > tryAt,
      unknown > ask,
      fetchUnit > unknown,
      catchAt > fetchUnit,
      load.lastIndexOf('} catch (err) {') === catchAt,
    ]).toEqual([true, true, true, true, true, true]);
  });
  it('could not ask: the claim, both restores and both draft timers all come after the throw, in the try', () => {
    // Loss (c) of round 1: a draft timer started by an open that could not ask removed this tab's own draft. No E2E
    // checks it. Only drafts-per-person.spec.js makes the segment editor's ask fail, and its tests do so on a fresh
    // page, whose new tabId names no stored key, or with rows typed into, which the timer writes rather than removes. A
    // same-page E2E could see it (an open pane left by a 503 OPENING_UNRECORDED reload, then an open that cannot ask,
    // then a wait past one tick), and none has been built. So the order is held here: each call lies between the throw
    // and the catch.
    const unknown = tryPart.search(/if \(now === undefined\) throw new Error\(/);
    const after = [
      'tabGuard.claim(',
      'restoreDraft();',
      'startDraftTimer();',
      'figStartDraftTimer();',
      'loadFigures(moduleId)',
    ].map((call) => [call, tryPart.indexOf(call) > unknown]);
    expect([unknown > -1, after]).toEqual([
      true,
      [
        ['tabGuard.claim(', true],
        ['restoreDraft();', true],
        ['startDraftTimer();', true],
        ['figStartDraftTimer();', true],
        ['loadFigures(moduleId)', true],
      ],
    ]);
  });
  it('the segment draft restore is unconditional, as before §C218', () => {
    expect(load.match(/[^\n]*restoreDraft\(\);/g)).toEqual(['      restoreDraft();']);
  });
  it('loadFigures has no restoreFigureDraft option, and restores unless it carries typed text over from the screen', () => {
    const figures = code(between('async function loadFigures(', 'function figSaveDraft('));
    expect([
      src.includes('restoreFigureDraft'),
      load.match(/loadFigures\([^)]*\)/g),
      // Only a `preserve` load of the unit on screen carries, so every other load still restores.
      figures.match(/[^\n]*\bcarry =[^\n]*/g),
      figures.match(/[^\n]*figRestoreDraft\(figures\);/g),
    ]).toEqual([
      false,
      ['loadFigures(moduleId)'],
      ['    const carry = preserve && figuresModuleId === moduleId;'],
      ['      if (!carry) figRestoreDraft(figures);'],
    ]);
  });
  it('signedInChanged: someone else or nobody is a change; the same person or no answer is not', () => {
    const changed = new Function(
      'userStorage',
      `${between('function signedInChanged(', 'async function loadModule(')} return signedInChanged;`
    )({ userId: () => '1' });
    expect([changed('2'), changed(null), changed('1'), changed(undefined)]).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });
});

describe("loadModule's ask before the unit is fetched, run on its own source", () => {
  const UI = new Function(
    `${readFileSync(join(serverDir, 'public', 'js', 'ui-strings.js'), 'utf-8')}; return UI;`
  )();

  /**
   * loadModule's lines from the ask up to (not including) the unit's fetch, run with a stand-in userStorage (the page
   * learned '1'; asked now, it answers `now`) and a counted reload. 'fetch' means it would go on to fetch the unit.
   */
  async function askBeforeFetch(now) {
    const calls = { reloads: 0 };
    const run = new Function(
      'userStorage',
      'window',
      'UI',
      `${between('function signedInChanged(', 'async function loadModule(')}
       return async function () {
         ${between('const now = await userStorage.signedInNow();', 'moduleData = await fetchJson(')}
         return 'fetch';
       };`
    )(
      { userId: () => '1', signedInNow: async () => now },
      {
        location: {
          reload: () => {
            calls.reloads++;
          },
        },
      },
      UI
    );
    let outcome;
    try {
      outcome = await run();
    } catch (e) {
      outcome = { threw: e.message };
    }
    return { outcome, calls };
  }

  it('could not ask: it throws, with an existing string as its cause, and never reaches the fetch', async () => {
    expect(UI.pipeline.connectionLost).toMatch(/\S/);
    expect(await askBeforeFetch(undefined)).toEqual({
      outcome: { threw: UI.pipeline.connectionLost },
      calls: { reloads: 0 },
    });
  });
  it('the same person: it goes on to fetch the unit', async () => {
    expect(await askBeforeFetch('1')).toEqual({ outcome: 'fetch', calls: { reloads: 0 } });
  });
  it('someone else: it reloads and returns before the fetch', async () => {
    expect(await askBeforeFetch('2')).toEqual({ outcome: undefined, calls: { reloads: 1 } });
  });
  it('nobody: it reloads and returns before the fetch', async () => {
    expect(await askBeforeFetch(null)).toEqual({ outcome: undefined, calls: { reloads: 1 } });
  });
});
