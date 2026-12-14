/**
 * tabGuard's page-load 7-day sweep reaches every person's drafts AND their
 * queued and parked saves (§C218). Each test asserts the CONSEQUENCE on storage
 * after the real tabGuard runs, never that a literal sits in a list.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { createSaveRetry } = require('../public/js/saveRetry');

const DAY = 24 * 60 * 60 * 1000;

describe('tabGuard sweep over per-person keys', () => {
  let store;
  const savedGlobals = {};

  beforeEach(() => {
    store = new Map();
    const localStorage = {
      get length() {
        return store.size;
      },
      key: (i) => [...store.keys()][i] ?? null,
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    };
    for (const [name, value] of [
      ['localStorage', localStorage],
      ['window', { addEventListener() {} }],
      ['document', { addEventListener() {} }],
      ['BroadcastChannel', undefined],
    ]) {
      savedGlobals[name] = globalThis[name];
      globalThis[name] = value;
    }
  });

  afterEach(() => {
    for (const name of Object.keys(savedGlobals)) globalThis[name] = savedGlobals[name];
    delete require.cache[require.resolve('../public/js/tabGuard')];
  });

  function sweep() {
    delete require.cache[require.resolve('../public/js/tabGuard')];
    require('../public/js/tabGuard'); // runs cleanupStaleDrafts() on load
  }

  it('removes a stale scoped draft and keeps a fresh one', () => {
    const stale = 'seg-draft:u=B:bok/3/m1:t1';
    const fresh = 'seg-draft:u=B:bok/3/m1:t2';
    store.set(stale, JSON.stringify({ ts: Date.now() - 8 * DAY }));
    store.set(fresh, JSON.stringify({ ts: Date.now() }));
    sweep();
    expect(store.has(stale)).toBe(false);
    expect(store.has(fresh)).toBe(true);
  });

  it("keeps exactly the fresh item of a person's queue", () => {
    const key = 'saveRetryQueue:u=B:';
    const old = { id: 'old', createdAt: Date.now() - 8 * DAY };
    const fresh = { id: 'new', createdAt: Date.now() - 1000 };
    store.set(key, JSON.stringify([old, fresh]));
    sweep();
    expect(JSON.parse(store.get(key))).toEqual([fresh]);
  });

  it("removes a person's parked list whose items are all stale", () => {
    const key = 'saveRetryParked:u=B:';
    store.set(key, JSON.stringify([{ id: 'a', parkedAt: Date.now() - 8 * DAY }]));
    sweep();
    expect(store.has(key)).toBe(false);
  });

  it('removes a bare legacy queue whose items are all stale', () => {
    store.set('saveRetryQueue', JSON.stringify([{ id: 'a', createdAt: Date.now() - 8 * DAY }]));
    sweep();
    expect(store.has('saveRetryQueue')).toBe(false);
  });

  it('control: a bare legacy parked list with a fresh item stays byte for byte', () => {
    const raw = JSON.stringify([{ id: 'a', parkedAt: Date.now() - 1000 }]);
    store.set('saveRetryParked', raw);
    sweep();
    expect(store.get('saveRetryParked')).toBe(raw);
  });

  it('removes a queue that is not valid JSON', () => {
    store.set('saveRetryQueue:u=C:', 'not json');
    sweep();
    expect(store.has('saveRetryQueue:u=C:')).toBe(false);
  });

  // T3 F3/F4: the sweep reaches a queue or parked list by its exact name ('saveRetryQueue', or 'saveRetryQueue:' and
  // more), never a neighbouring key that merely starts with it. The real stale queue beside it is the control.
  it('a neighbouring key such as saveRetryQueueX survives byte for byte, while a stale real queue beside it is removed', () => {
    const neighbour = JSON.stringify([{ id: 'x', createdAt: Date.now() - 8 * DAY }]);
    store.set('saveRetryQueueX', neighbour);
    store.set(
      'saveRetryQueue:u=B:',
      JSON.stringify([{ id: 'a', createdAt: Date.now() - 8 * DAY }])
    );
    sweep();
    expect([store.get('saveRetryQueueX'), store.has('saveRetryQueue:u=B:')]).toEqual([
      neighbour,
      false,
    ]);
  });

  // W6 (T3-F3): the sweep ages a queued item by `createdAt` and a parked one by `parkedAt`, field names it shares with
  // saveRetry.js, which writes them. Here the items are written by the real createSaveRetry, so a rename on either side
  // fails this test: a fresh queued item and a fresh parked one survive the real sweep, and the same two written eight
  // days ago (through the instance's clock) are swept in the same run.
  it('a queued and a parked item written by saveRetry survive the sweep, and the same two written 8 days ago do not', async () => {
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    const clock = { t: 0 };
    const writeOne = async ({ key, parked, at }) => {
      clock.t = at;
      const timers = [];
      const answers = [
        { ok: false, status: 500, json: async () => ({}) }, // the live save: queued
        { ok: false, status: 409, json: async () => ({ error: 'conflict' }) }, // its replay: parked
      ];
      const sr = createSaveRetry({
        owner: { ready: async () => 'B', userId: () => 'B', signedInNow: async () => 'B' },
        fetch: async () => answers.shift(),
        storage: globalThis.localStorage,
        setTimeout: (fn) => timers.push(fn),
        clearTimeout: () => {},
        now: () => clock.t,
        toast: () => {},
        keyPolicies: [{ prefix: 'seg:', parkRefused: true }],
      });
      await sr.attempt(key, '/api/x', { method: 'POST', body: key }).catch(() => {});
      if (parked) {
        await timers.shift()();
        await settle();
      }
    };
    const fresh = Date.now() - 1000;
    const stale = Date.now() - 8 * DAY;
    await writeOne({ key: 'seg:queued-fresh', parked: false, at: fresh });
    await writeOne({ key: 'seg:queued-stale', parked: false, at: stale });
    await writeOne({ key: 'seg:parked-fresh', parked: true, at: fresh });
    await writeOne({ key: 'seg:parked-stale', parked: true, at: stale });
    const keysIn = (k) => JSON.parse(store.get(k) || '[]').map((item) => item.key);
    // What saveRetry wrote, before the sweep: both of each.
    expect([keysIn('saveRetryQueue:u=B:'), keysIn('saveRetryParked:u=B:')]).toEqual([
      ['seg:queued-fresh', 'seg:queued-stale'],
      ['seg:parked-fresh', 'seg:parked-stale'],
    ]);
    sweep();
    expect([keysIn('saveRetryQueue:u=B:'), keysIn('saveRetryParked:u=B:')]).toEqual([
      ['seg:queued-fresh'],
      ['seg:parked-fresh'],
    ]);
  });

  // W4 (Task 3 F2): the sweep runs as the script loads, before window.tabGuard is assigned, and both editors read
  // tabGuard.tabId for every draft key. A storage that throws there (here the trim write, refused as a full storage
  // refuses it) must cost the sweep, never the page's tabGuard. `refused` shows the throw really happened.
  it('a storage that throws during the load-time sweep still leaves window.tabGuard defined (W4)', () => {
    const key = 'saveRetryQueue:u=B:';
    const old = { id: 'old', createdAt: Date.now() - 8 * DAY };
    const fresh = { id: 'new', createdAt: Date.now() - 1000 };
    store.set(key, JSON.stringify([old, fresh])); // one item to trim: the sweep writes the shorter list
    let refused = 0;
    globalThis.localStorage.setItem = () => {
      refused++;
      throw Object.assign(new Error('quota'), { name: 'QuotaExceededError' });
    };
    try {
      sweep();
    } catch {
      // the old code throws out of the script's load; what the page has afterwards is what is asserted
    }
    expect([refused, typeof globalThis.window.tabGuard?.tabId]).toEqual([1, 'string']);
  });
});
