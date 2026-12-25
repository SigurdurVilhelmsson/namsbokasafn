// server/__tests__/saveRetryQueue.test.js
/**
 * Behavioral tests for the save-retry queue (item 13, finding 8) — the first
 * non-static coverage of this module, via createSaveRetry's injectable deps.
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
import vm from 'vm';

const require = createRequire(import.meta.url);
const { createSaveRetry, DEFAULT_KEY_POLICIES } = require('../public/js/saveRetry');
const { scopedNamespace } = require('../public/js/user-storage');

const QUEUE_A = scopedNamespace('saveRetryQueue:', 'A');
const PARKED_A = scopedNamespace('saveRetryParked:', 'A');

// owner: who the page's helper reports (a function makes it change over time); signedIn: what a replay's
// fresh lookup answers (a promise makes it answer later). As in the real helper (user-storage.js), userId() is
// null until a ready() call has resolved, and is then the id that call resolved. `ready` lets a test decide what
// ready() resolves to and when; by default it resolves `owner` at once. A test that reads storage through the
// instance before anything has asked ready() resolves it first with h.ready(). toastThrows: a predicate on the
// message; a toast it matches is recorded and then throws, as a broken DOM toast would.
function makeHarness({
  clock,
  keyPolicies,
  owner = 'A',
  signedIn = () => 'A',
  ready,
  storage: sharedStore,
  toastThrows,
} = {}) {
  const store = sharedStore || new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  let nextTimer = 1;
  const timers = new Map();
  const setTimeoutFn = (fn, delay) => {
    const id = nextTimer++;
    timers.set(id, { fn, delay });
    return id;
  };
  const clearTimeoutFn = (id) => timers.delete(id);
  const fireAllTimers = async () => {
    const batch = [...timers.values()];
    timers.clear();
    for (const t of batch) await t.fn();
  };
  // Fire exactly the oldest live timer (models a single scheduled retry firing
  // while others stay pending — needed to interleave an in-flight retry with a
  // newer save). Awaits only the timer callback, NOT the fetch it schedules, so
  // a deferred fetch entry stays in flight after this resolves.
  const fireNext = async () => {
    const [id, t] = [...timers.entries()][0];
    timers.delete(id);
    await t.fn();
  };
  const fetchCalls = [];
  let fetchScript = [];
  const ok = (body) => () =>
    Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body || {}) });
  const fail500 = () => () =>
    Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) });
  const fetchFn = (url, options) => {
    fetchCalls.push({ url, options });
    const next = fetchScript.shift();
    return (next || ok())();
  };
  const toasts = [];
  let knownId = null;
  const ownerFake = {
    ready: () =>
      Promise.resolve(ready ? ready() : typeof owner === 'function' ? owner() : owner).then(
        (id) => {
          knownId = id;
          return id;
        }
      ),
    userId: () => knownId,
    signedInNow: () => Promise.resolve(signedIn()),
  };
  const sr = createSaveRetry({
    fetch: fetchFn,
    storage,
    setTimeout: setTimeoutFn,
    clearTimeout: clearTimeoutFn,
    now: () => (clock ? clock.t : 1_000_000),
    toast: (message, type) => {
      toasts.push({ message, type });
      if (toastThrows && toastThrows(message)) throw new Error('toast failed');
    },
    keyPolicies,
    owner: ownerFake,
  });
  const queue = () => JSON.parse(store.get(QUEUE_A) || '[]');
  return {
    sr,
    ready: ownerFake.ready,
    queue,
    timers,
    fireAllTimers,
    fireNext,
    fetchCalls,
    toasts,
    setFetchScript: (s) => (fetchScript = s),
    ok,
    fail500,
    store,
  };
}

describe('saveRetry factory smoke (behavior-preserving refactor)', () => {
  it('successful save resolves with parsed JSON and queues nothing', async () => {
    const h = makeHarness();
    h.setFetchScript([h.ok({ success: true })]);
    const result = await h.sr.attempt('seg:k1', '/api/x', { method: 'POST' });
    expect(result).toEqual({ success: true });
    expect(h.queue()).toEqual([]);
    expect(h.timers.size).toBe(0);
  });

  it('5xx failure queues the item, schedules a retry, and rejects', async () => {
    const h = makeHarness();
    h.setFetchScript([h.fail500()]);
    await expect(h.sr.attempt('seg:k1', '/api/x', { method: 'POST' })).rejects.toThrow(
      /reyni aftur/
    );
    expect(h.queue()).toHaveLength(1);
    expect(h.timers.size).toBe(1);
  });

  it('queued retry that succeeds removes the entry', async () => {
    const h = makeHarness();
    h.setFetchScript([h.fail500(), h.ok()]);
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST' }).catch(() => {});
    await h.fireAllTimers();
    expect(h.queue()).toEqual([]);
  });
});

describe('saveRetry stale-replay cancellation (finding 8)', () => {
  it('a successful save purges an earlier failed save queued under the same key', async () => {
    const h = makeHarness();
    h.setFetchScript([h.fail500(), h.ok()]);
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'OLD' }).catch(() => {});
    expect(h.queue()).toHaveLength(1);

    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'NEW' });
    expect(h.queue()).toEqual([]); // entry purged
    expect(h.timers.size).toBe(0); // timer cancelled

    await h.fireAllTimers(); // nothing scheduled — the stale body can never replay
    expect(h.fetchCalls.filter((c) => c.options.body === 'OLD')).toHaveLength(1); // only the original attempt
  });

  it('a firing timer aborts silently when its entry was removed (cross-tab success)', async () => {
    const h = makeHarness();
    h.setFetchScript([h.fail500()]);
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'OLD' }).catch(() => {});
    expect(h.timers.size).toBe(1);

    h.store.delete(QUEUE_A); // another tab's success cleared storage
    const callsBefore = h.fetchCalls.length;
    await h.fireAllTimers();
    expect(h.fetchCalls.length).toBe(callsBefore); // no replay fetch
    expect(h.toasts.filter((t) => t.type === 'error').length).toBe(1); // only the original failure toast
  });

  it('a newer failed save replaces the entry AND cancels the old timer (one live timer per key)', async () => {
    const h = makeHarness();
    h.setFetchScript([h.fail500(), h.fail500(), h.ok()]);
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'V1' }).catch(() => {});
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'V2' }).catch(() => {});

    expect(h.queue()).toHaveLength(1);
    expect(h.queue()[0].options.body).toBe('V2');
    expect(h.timers.size).toBe(1); // old timer cancelled, exactly one live

    await h.fireAllTimers();
    const retryBodies = h.fetchCalls.slice(2).map((c) => c.options.body);
    expect(retryBodies).toEqual(['V2']); // V1 never replays
  });

  it('retry uses the STORED entry, not the timer closure copy', async () => {
    const h = makeHarness();
    h.setFetchScript([h.fail500(), h.ok()]);
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'V1' }).catch(() => {});
    // Simulate another tab replacing the entry's body but keeping key+qid
    // (degenerate but pins the read-from-storage contract).
    const q = h.queue();
    q[0].options.body = 'V1-updated';
    h.store.set(QUEUE_A, JSON.stringify(q));
    await h.fireAllTimers();
    expect(h.fetchCalls[h.fetchCalls.length - 1].options.body).toBe('V1-updated');
  });
});

describe('saveRetry stale in-flight completion (final-review finding B)', () => {
  // Drain the microtask+macrotask queue so a resolved fetch's .then/.catch runs.
  const tick = () => new Promise((r) => setImmediate(r));

  // A fetch-script entry whose promise the test resolves by hand — models a
  // retry fetch that is still in flight while a newer save arrives.
  function makeDeferred() {
    let resolveFn;
    const promise = new Promise((res) => {
      resolveFn = res;
    });
    return { entry: () => promise, resolve: (v) => resolveFn(v) };
  }
  const res500 = { ok: false, status: 500, json: () => Promise.resolve({}) };
  const res200 = { ok: true, status: 200, json: () => Promise.resolve({}) };
  const res409 = { ok: false, status: 409, json: () => Promise.resolve({}) };

  it('stale retry-again completion does not evict the newer entry nor cancel its timer', async () => {
    const h = makeHarness();
    const stale = makeDeferred();
    // [attempt V1 fails] [timer1 retry — in flight] [attempt V2 fails] [timer2 retry ok]
    h.setFetchScript([h.fail500(), stale.entry, h.fail500(), h.ok()]);

    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'V1' }).catch(() => {});
    const qid1 = h.queue()[0].qid;

    // timer1 fires → its retry fetch is deferred (in flight).
    await h.fireNext();

    // While the stale retry is in flight, V2 fails and replaces the entry (qid2).
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'V2' }).catch(() => {});
    const qid2 = h.queue()[0].qid;
    expect(qid2).not.toBe(qid1);
    expect(h.queue()[0].options.body).toBe('V2');

    // The stale (qid1) retry now completes with a retryable 5xx.
    stale.resolve(res500);
    await tick();

    // The newer entry survives untouched — no re-queue of qid1 over qid2.
    expect(h.queue()).toHaveLength(1);
    expect(h.queue()[0].qid).toBe(qid2);
    expect(h.queue()[0].options.body).toBe('V2');

    // …and V2's timer still fires and posts V2's body.
    await h.fireNext();
    expect(h.fetchCalls[h.fetchCalls.length - 1].options.body).toBe('V2');
  });

  it('stale terminal-failure completion does not remove the newer entry', async () => {
    const h = makeHarness();
    const stale = makeDeferred();
    h.setFetchScript([h.fail500(), stale.entry, h.fail500()]);

    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'V1' }).catch(() => {});
    await h.fireNext();
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'V2' }).catch(() => {});
    const qid2 = h.queue()[0].qid;

    // Non-retryable 4xx on the stale retry → terminal (removeFromQueue) branch.
    stale.resolve(res409);
    await tick();

    expect(h.queue()).toHaveLength(1);
    expect(h.queue()[0].qid).toBe(qid2);
    expect(h.queue()[0].options.body).toBe('V2');
  });

  it('stale success completion does not remove the newer entry nor show a success toast', async () => {
    const h = makeHarness();
    const stale = makeDeferred();
    h.setFetchScript([h.fail500(), stale.entry, h.fail500()]);

    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'V1' }).catch(() => {});
    await h.fireNext();
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'V2' }).catch(() => {});
    const qid2 = h.queue()[0].qid;
    const successBefore = h.toasts.filter((t) => t.type === 'success').length;

    // A late success on the stale retry must not purge the newer save.
    stale.resolve(res200);
    await tick();

    expect(h.queue()).toHaveLength(1);
    expect(h.queue()[0].qid).toBe(qid2);
    expect(h.toasts.filter((t) => t.type === 'success').length).toBe(successBefore);
  });
});

const res = (status, body) => () =>
  Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });
const notJson = (status) => () =>
  Promise.resolve({ ok: false, status, json: () => Promise.reject(new SyntaxError('html')) });
const settle = async () => {
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
};
const DAY = 24 * 60 * 60 * 1000;

describe('saveRetry refusal codes (G1.1, spec §5.18, T23)', () => {
  it('a non-retryable answer carries err.code and err.data, and is not queued', async () => {
    const h = makeHarness();
    const body = { error: 'STALE_BASE', message: 'Textinn hefur breyst.' };
    h.setFetchScript([res(409, body)]);
    const err = await h.sr.attempt('seg:b/1/m:s1', '/api/x', { method: 'POST' }).catch((e) => e);
    expect(err.status).toBe(409);
    expect(err.code).toBe('STALE_BASE');
    expect(err.data).toEqual(body);
    expect(err.message).toBe('Textinn hefur breyst.');
    expect(h.queue()).toEqual([]);
  });

  it('control: a 5xx carries no code and is queued', async () => {
    const h = makeHarness();
    h.setFetchScript([res(500, { error: 'boom' })]);
    const err = await h.sr.attempt('seg:b/1/m:s1', '/api/x', { method: 'POST' }).catch((e) => e);
    expect(err.code).toBeUndefined();
    expect(h.queue()).toHaveLength(1);
  });

  it("a refusal whose body is not JSON keeps today's message and has no code", async () => {
    const h = makeHarness();
    h.setFetchScript([notJson(409)]);
    const err = await h.sr.attempt('seg:b/1/m:s1', '/api/x', { method: 'POST' }).catch((e) => e);
    expect(err.message).toBe('Villa 409');
    expect(err.code).toBeUndefined();
    expect(err.data).toBeUndefined();
  });
});

describe('saveRetry key policies: replays marked, refused or exhausted replays parked (§5.9, §5.6, decision 28)', () => {
  const BODY = JSON.stringify({ segmentId: 's1', editedContent: 'typed', clientActionId: 'a1' });

  it('marks a replay replayed: true and leaves the stored entry as sent', async () => {
    const h = makeHarness();
    h.sr.setKeyPolicy('seg:', { markReplayed: true });
    h.setFetchScript([h.fail500(), h.ok()]);
    await h.sr.attempt('seg:b/1/m:s1', '/api/x', { method: 'POST', body: BODY }).catch(() => {});
    expect(h.queue()[0].options.body).toBe(BODY);
    await h.fireAllTimers();
    expect(h.fetchCalls[0].options.body).toBe(BODY); // the live attempt carries no flag
    expect(JSON.parse(h.fetchCalls[1].options.body)).toEqual({
      ...JSON.parse(BODY),
      replayed: true,
    });
  });

  it('control: a key with no policy replays byte-identical (loc:, which the Pass 2 editor queued under until §C218 D16)', async () => {
    const h = makeHarness();
    h.sr.setKeyPolicy('seg:', { markReplayed: true });
    h.setFetchScript([h.fail500(), h.ok()]);
    await h.sr.attempt('loc:b/1/m:s1', '/api/x', { method: 'POST', body: BODY }).catch(() => {});
    await h.fireAllTimers();
    expect(h.fetchCalls[1].options.body).toBe(BODY);
  });

  it('DEFAULT_KEY_POLICIES mark a seg: and an acc: replay with no page policy; loc: is untouched (decision 27)', async () => {
    const h = makeHarness({ keyPolicies: DEFAULT_KEY_POLICIES }); // what the browser wiring passes, on every page
    h.setFetchScript([h.fail500(), h.fail500(), h.fail500(), h.ok(), h.ok(), h.ok()]);
    for (const key of ['seg:b/1/m:s1', 'acc:b/1/m:s1', 'loc:b/1/m:s1']) {
      await h.sr
        .attempt(key, `/api/${key.slice(0, 3)}`, { method: 'POST', body: BODY })
        .catch(() => {});
    }
    await h.fireAllTimers();
    const replays = Object.fromEntries(h.fetchCalls.slice(3).map((c) => [c.url, c.options.body]));
    expect(JSON.parse(replays['/api/seg'])).toEqual({ ...JSON.parse(BODY), replayed: true });
    expect(JSON.parse(replays['/api/acc'])).toEqual({ ...JSON.parse(BODY), replayed: true });
    expect(replays['/api/loc']).toBe(BODY); // control: a key with no policy replays byte-identical
  });

  it('the browser wiring registers DEFAULT_KEY_POLICIES before it schedules processQueue', () => {
    const src = require('fs').readFileSync(require.resolve('../public/js/saveRetry'), 'utf-8');
    const wiring = src.slice(src.indexOf('root.saveRetry = createSaveRetry('));
    expect(wiring).toMatch(/keyPolicies:\s*DEFAULT_KEY_POLICIES/);
    expect(wiring.indexOf('keyPolicies')).toBeLessThan(wiring.indexOf('processQueue'));
  });

  it('parks a 409 answered to a replay, hands it to the owner once, and empties the queue', async () => {
    const h = makeHarness();
    const seen = [];
    h.sr.setKeyPolicy('seg:', { parkRefused: true, onParked: (item) => seen.push(item) });
    h.setFetchScript([h.fail500(), res(409, { error: 'STALE_BASE', message: 'm' })]);
    await h.sr.attempt('seg:b/1/m:s1', '/api/x', { method: 'POST', body: BODY }).catch(() => {});
    await h.fireAllTimers();
    await settle();
    const parked = {
      key: 'seg:b/1/m:s1',
      url: '/api/x',
      body: BODY,
      status: 409,
      code: 'STALE_BASE',
      message: 'm',
      parkedAt: 1_000_000,
    };
    expect(seen).toEqual([parked]);
    expect(h.queue()).toEqual([]);
    expect(h.toasts.at(-1).message).toMatch(/geymdur/);
    expect(h.sr.takeParked('seg:b/1/m:')).toEqual([parked]);
    expect(h.sr.takeParked('seg:b/1/m:')).toEqual([]); // taken once
  });

  it("control: the same refusal on a key with no policy is dropped with today's toast", async () => {
    const h = makeHarness();
    h.sr.setKeyPolicy('seg:', { parkRefused: true });
    h.setFetchScript([h.fail500(), res(409, { error: 'conflict', message: 'm' })]);
    await h.sr.attempt('loc:b/1/m:s1', '/api/x', { method: 'POST', body: BODY }).catch(() => {});
    await h.fireAllTimers();
    await settle();
    expect(h.sr.takeParked('loc:')).toEqual([]);
    expect(h.toasts.at(-1).message).toMatch(/Vista mistókst eftir/);
  });

  it('parks any non-5xx answer to a replay, a 404 too (spec §5.6, decision 28); a 5xx is retried instead', async () => {
    const h = makeHarness();
    h.sr.setKeyPolicy('seg:', { parkRefused: true });
    h.setFetchScript([h.fail500(), res(404, { error: 'segment not found' })]);
    await h.sr.attempt('seg:b/1/m:s1', '/api/x', { method: 'POST', body: BODY }).catch(() => {});
    await h.fireAllTimers();
    await settle();
    expect(
      h.sr.takeParked('seg:b/1/m:s1', { exact: true }).map((p) => [p.key, p.status, p.code])
    ).toEqual([['seg:b/1/m:s1', 404, 'segment not found']]);
    // Control, same harness: a 5xx answered to a replay is queued again, never parked.
    h.setFetchScript([h.fail500(), h.fail500()]);
    await h.sr.attempt('seg:b/1/m:s2', '/api/x', { method: 'POST', body: BODY }).catch(() => {});
    await h.fireAllTimers();
    await settle();
    expect(h.sr.takeParked('seg:b/1/m:s2', { exact: true })).toEqual([]);
    expect(h.queue().map((q) => q.key)).toEqual(['seg:b/1/m:s2']);
  });

  // [USER] 2026-11-04 (decision 28): a 5xx that exhausts MAX_ATTEMPTS (3) is parked too. The policy goes in through
  // deps, as the browser wiring passes DEFAULT_KEY_POLICIES, so the red run reaches today's terminal branch instead of
  // stopping at a missing setKeyPolicy. Three rounds: the live 5xx queues attempt 1, replays 1 and 2 re-queue, and
  // replay 3 has no attempt left.
  const exhaust = async (h) => {
    for (let round = 0; round < 3; round++) {
      await h.fireAllTimers();
      await settle();
    }
  };

  it('parks a 5xx that exhausts the retries, with its status and code, and hands it to the owner', async () => {
    const seen = [];
    const h = makeHarness({
      keyPolicies: [{ prefix: 'seg:', parkRefused: true, onParked: (item) => seen.push(item) }],
    });
    h.setFetchScript([
      h.fail500(),
      h.fail500(),
      h.fail500(),
      res(503, { error: 'unavailable', message: 'm' }),
    ]);
    await h.sr.attempt('seg:b/1/m:s1', '/api/x', { method: 'POST', body: BODY }).catch(() => {});
    await exhaust(h);
    expect(h.fetchCalls).toHaveLength(4); // the live attempt and three replays: nothing was cut short
    expect(h.toasts.at(-1).message).toBe(
      'Vista mistókst eftir 3 tilraunir — textinn var geymdur og birtist aftur í bútnum.'
    );
    const parked = {
      key: 'seg:b/1/m:s1',
      url: '/api/x',
      body: BODY,
      status: 503,
      code: 'unavailable',
      message: 'm',
      parkedAt: 1_000_000,
    };
    expect(seen).toEqual([parked]);
    expect(h.queue()).toEqual([]);
    expect(h.sr.takeParked('seg:b/1/m:s1', { exact: true })).toEqual([parked]);
  });

  it('an exhausted 5xx whose body is not JSON parks with no code', async () => {
    const h = makeHarness({ keyPolicies: [{ prefix: 'seg:', parkRefused: true }] });
    h.setFetchScript([h.fail500(), h.fail500(), h.fail500(), notJson(502)]);
    await h.sr.attempt('seg:b/1/m:s1', '/api/x', { method: 'POST', body: BODY }).catch(() => {});
    await exhaust(h);
    expect(h.sr.takeParked('seg:').map((p) => [p.status, p.code, p.message])).toEqual([
      [502, null, null],
    ]);
  });

  it("control: a key with no policy still drops an exhausted 5xx with today's toast", async () => {
    const h = makeHarness({ keyPolicies: [{ prefix: 'seg:', parkRefused: true }] });
    h.setFetchScript([h.fail500(), h.fail500(), h.fail500(), h.fail500()]);
    await h.sr.attempt('loc:b/1/m:s1', '/api/x', { method: 'POST', body: BODY }).catch(() => {});
    await exhaust(h);
    expect(h.toasts.at(-1).message).toBe(
      'Vista mistókst eftir 3 tilraunir. Vinsamlegast reyndu aftur.'
    );
    expect(h.queue()).toEqual([]);
    expect(h.sr.takeParked('loc:')).toEqual([]);
  });

  // [USER] 2026-11-04, a later answer (decision 28): a replay whose NETWORK failures exhaust MAX_ATTEMPTS is kept too.
  // A fetch that reaches no server rejects with a TypeError, which isRetryableError counts as a network failure, so
  // the replay's .catch handles it, not the .then above. The same three rounds as `exhaust`.
  const netFail = () => () => Promise.reject(new TypeError('Failed to fetch'));

  it('parks a replay whose network failures exhaust the retries, with no status or code, and hands it to the owner', async () => {
    const seen = [];
    const h = makeHarness({
      keyPolicies: [{ prefix: 'seg:', parkRefused: true, onParked: (item) => seen.push(item) }],
    });
    h.setFetchScript([netFail(), netFail(), netFail(), netFail()]);
    await h.sr.attempt('seg:b/1/m:s1', '/api/x', { method: 'POST', body: BODY }).catch(() => {});
    await exhaust(h);
    expect(h.fetchCalls).toHaveLength(4); // the live attempt and three replays: nothing was cut short
    expect(h.toasts.at(-1).message).toBe(
      'Vista mistókst eftir 3 tilraunir — textinn var geymdur og birtist aftur í bútnum.'
    );
    const parked = {
      key: 'seg:b/1/m:s1',
      url: '/api/x',
      body: BODY,
      status: null, // no answer reached the page: how a parked item says "network"
      code: null,
      message: null,
      parkedAt: 1_000_000,
    };
    expect(seen).toEqual([parked]);
    expect(h.queue()).toEqual([]);
    expect(h.sr.takeParked('seg:b/1/m:s1', { exact: true })).toEqual([parked]);
  });

  it('control: a network failure with an attempt left is retried, not parked, and a later 200 succeeds', async () => {
    const seen = [];
    const h = makeHarness({
      keyPolicies: [{ prefix: 'seg:', parkRefused: true, onParked: (item) => seen.push(item) }],
    });
    h.setFetchScript([netFail(), netFail(), netFail(), h.ok()]);
    await h.sr.attempt('seg:b/1/m:s1', '/api/x', { method: 'POST', body: BODY }).catch(() => {});
    for (let round = 0; round < 2; round++) {
      await h.fireAllTimers();
      await settle();
    }
    // Two replays failed on the network: the item waits for its last attempt, and nothing is parked.
    expect(h.queue().map((q) => [q.key, q.attempts])).toEqual([['seg:b/1/m:s1', 3]]);
    expect(seen).toEqual([]);
    await h.fireAllTimers();
    await settle();
    expect(h.fetchCalls).toHaveLength(4);
    expect(h.toasts.at(-1)).toEqual({ message: 'Vista tókst eftir endurtilraun', type: 'success' });
    expect(h.queue()).toEqual([]);
    expect(seen).toEqual([]);
    expect(h.sr.takeParked('seg:')).toEqual([]);
  });

  it('control: a key with no policy still drops a replay whose network failures exhaust the retries', async () => {
    const h = makeHarness({ keyPolicies: [{ prefix: 'seg:', parkRefused: true }] });
    h.setFetchScript([netFail(), netFail(), netFail(), netFail()]);
    await h.sr.attempt('loc:b/1/m:s1', '/api/x', { method: 'POST', body: BODY }).catch(() => {});
    await exhaust(h);
    expect(h.fetchCalls).toHaveLength(4);
    expect(h.toasts.at(-1).message).toBe(
      'Vista mistókst eftir 3 tilraunir. Vinsamlegast reyndu aftur.'
    );
    expect(h.queue()).toEqual([]);
    expect(h.sr.takeParked('loc:')).toEqual([]);
  });

  // The .catch parking branch's other half: only a failure isRetryableError counts as a network failure parks. Any
  // other rejection (here a plain Error: not a TypeError, no status) keeps today's drop on a parkRefused key too.
  // Its positive control is the network-exhausted test above: the same key, policy and position, with a TypeError.
  it('control: a last replay that fails with an error other than a network failure is dropped, not parked', async () => {
    const seen = [];
    const h = makeHarness({
      keyPolicies: [{ prefix: 'seg:', parkRefused: true, onParked: (item) => seen.push(item) }],
    });
    h.setFetchScript([netFail(), netFail(), netFail(), () => Promise.reject(new Error('x'))]);
    await h.sr.attempt('seg:b/1/m:s1', '/api/x', { method: 'POST', body: BODY }).catch(() => {});
    await exhaust(h);
    expect(h.fetchCalls).toHaveLength(4);
    expect(h.toasts.at(-1).message).toBe(
      'Vista mistókst eftir 3 tilraunir. Vinsamlegast reyndu aftur.'
    );
    expect(h.queue()).toEqual([]);
    expect(seen).toEqual([]);
    expect(h.sr.takeParked('seg:')).toEqual([]);
  });

  it('a 409 to the LIVE attempt is never parked: the caller keeps that text', async () => {
    const h = makeHarness();
    const seen = [];
    h.sr.setKeyPolicy('seg:', { parkRefused: true, onParked: (item) => seen.push(item) });
    h.setFetchScript([res(409, { error: 'STALE_BASE', message: 'm' })]);
    const err = await h.sr
      .attempt('seg:b/1/m:s1', '/api/x', { method: 'POST', body: BODY })
      .catch((e) => e);
    expect(err.code).toBe('STALE_BASE');
    expect(seen).toEqual([]);
    await h.ready(); // the instance reads storage only once it knows the owner
    expect(h.sr.takeParked('seg:')).toEqual([]);
  });

  it('takeParked with exact: true takes one key, not every key it prefixes', async () => {
    const h = makeHarness();
    h.sr.setKeyPolicy('seg:', { parkRefused: true });
    h.setFetchScript([
      h.fail500(),
      h.fail500(),
      res(409, { error: 'conflict' }),
      res(409, { error: 'conflict' }),
    ]);
    await h.sr.attempt('seg:b/1/m:s1', '/api/x', { method: 'POST', body: BODY }).catch(() => {});
    await h.sr.attempt('seg:b/1/m:s10', '/api/x', { method: 'POST', body: BODY }).catch(() => {});
    await h.fireAllTimers();
    await settle();
    expect(h.sr.takeParked('seg:b/1/m:s1', { exact: true }).map((p) => p.key)).toEqual([
      'seg:b/1/m:s1',
    ]);
    // Control: a prefix take would have taken both; the other is still there.
    expect(h.sr.takeParked('seg:b/1/m:s1').map((p) => p.key)).toEqual(['seg:b/1/m:s10']);
  });

  it('processQueue drops a parked item older than 7 days and keeps a younger one', async () => {
    const clock = { t: 1_000_000 };
    const h = makeHarness({ clock });
    h.sr.setKeyPolicy('seg:', { parkRefused: true });
    h.setFetchScript([h.fail500(), res(409, { error: 'conflict' })]);
    await h.sr.attempt('seg:b/1/m:old', '/api/x', { method: 'POST', body: BODY }).catch(() => {});
    await h.fireAllTimers();
    await settle();
    clock.t += 6 * DAY;
    h.setFetchScript([h.fail500(), res(409, { error: 'conflict' })]);
    await h.sr.attempt('seg:b/1/m:new', '/api/x', { method: 'POST', body: BODY }).catch(() => {});
    await h.fireAllTimers();
    await settle();
    clock.t += 2 * DAY; // old is 8 days, new is 2
    await h.sr.processQueue();
    expect(h.sr.takeParked('seg:').map((p) => p.key)).toEqual(['seg:b/1/m:new']);
  });
});

// The segment editor registers its own seg: policy (parkRefused, onParked) on top of DEFAULT_KEY_POLICIES, which the
// browser wiring has already registered for seg:. That works only because a second setKeyPolicy for a prefix REPLACES
// the first: on a tie policyFor keeps the first policy it finds, so a kept duplicate would win and the refused replay
// would be dropped with today's toast.
describe('saveRetry setKeyPolicy: a second call for a prefix replaces the first (plan Task 20)', () => {
  const BODY = JSON.stringify({ segmentId: 's1', editedContent: 'typed', clientActionId: 'a1' });

  it('a page policy over DEFAULT_KEY_POLICIES parks a 409 answered to a seg: replay, still marked replayed', async () => {
    const h = makeHarness({ keyPolicies: DEFAULT_KEY_POLICIES });
    const seen = [];
    h.sr.setKeyPolicy('seg:', {
      markReplayed: true,
      parkRefused: true,
      onParked: (item) => seen.push(item.key),
    });
    h.setFetchScript([h.fail500(), res(409, { error: 'conflict', message: 'm' })]);
    await h.sr.attempt('seg:b/1/m:s1', '/api/x', { method: 'POST', body: BODY }).catch(() => {});
    await h.fireAllTimers();
    await settle();
    expect(h.fetchCalls).toHaveLength(2);
    expect(JSON.parse(h.fetchCalls[1].options.body)).toEqual({
      ...JSON.parse(BODY),
      replayed: true,
    });
    expect(seen).toEqual(['seg:b/1/m:s1']);
    expect(h.queue()).toEqual([]);
    expect(h.toasts.at(-1).message).toMatch(/geymdur/);
    expect(h.sr.takeParked('seg:').map((p) => [p.key, p.status, p.code])).toEqual([
      ['seg:b/1/m:s1', 409, 'conflict'],
    ]);
  });

  it('it replaces, it does not merge: a second policy without markReplayed leaves the replay unmarked', async () => {
    const h = makeHarness({ keyPolicies: DEFAULT_KEY_POLICIES });
    h.sr.setKeyPolicy('seg:', { parkRefused: true });
    h.setFetchScript([h.fail500(), res(409, { error: 'conflict', message: 'm' })]);
    await h.sr.attempt('seg:b/1/m:s1', '/api/x', { method: 'POST', body: BODY }).catch(() => {});
    await h.fireAllTimers();
    await settle();
    expect(h.fetchCalls[1].options.body).toBe(BODY); // the default's markReplayed is gone with it
    expect(h.sr.takeParked('seg:').map((p) => p.key)).toEqual(['seg:b/1/m:s1']);
  });
});

// PR1 review C20 (Review Focus 19): the Pass 2 editor's page registers only DEFAULT_KEY_POLICIES, and nothing on it
// takes a parked seg: item. So DEFAULT_KEY_POLICIES' seg: marks a replay and parks nothing: a refused or exhausted
// replay is dropped with today's toast, as at ed10180c. The parking cases above all register parkRefused themselves.
describe('saveRetry DEFAULT_KEY_POLICIES alone (the Pass 2 page): a refused or exhausted seg: replay is dropped (PR1 review C20)', () => {
  const BODY = JSON.stringify({ segmentId: 's1', editedContent: 'typed', clientActionId: 'a1' });
  const KEY = 'seg:b/1/m:s1';
  const netFail = () => () => Promise.reject(new TypeError('Failed to fetch'));
  const rounds = async (h, n) => {
    for (let round = 0; round < n; round++) {
      await h.fireAllTimers();
      await settle();
    }
  };
  // `tried`: the count as the toast says it, '1 tilraun' for one attempt ([USER] 2026-12-11), else 'N tilraunir'.
  const expectDropped = (h, tried) => {
    expect(h.toasts.at(-1)).toEqual({
      message: `Vista mistókst eftir ${tried}. Vinsamlegast reyndu aftur.`,
      type: 'error',
    });
    expect(h.toasts.some((t) => /geymdur/.test(t.message))).toBe(false); // no park toast at any point
    expect(h.queue()).toEqual([]);
    expect(h.sr.takeParked('seg:')).toEqual([]);
    expect(h.store.has(PARKED_A)).toBe(false);
  };
  // Control: every replay was a replay, so the default policy is the one deciding.
  const expectReplaysMarked = (h, n) => {
    expect(h.fetchCalls).toHaveLength(n + 1);
    expect(JSON.parse(h.fetchCalls[0].options.body).replayed).toBeUndefined(); // the live attempt
    for (const c of h.fetchCalls.slice(1)) expect(JSON.parse(c.options.body).replayed).toBe(true);
  };

  it('a replay answered 409 is dropped, not parked', async () => {
    const h = makeHarness({ keyPolicies: DEFAULT_KEY_POLICIES });
    h.setFetchScript([h.fail500(), res(409, { error: 'STALE_BASE', message: 'm' })]);
    await h.sr.attempt(KEY, '/api/x', { method: 'POST', body: BODY }).catch(() => {});
    await rounds(h, 1);
    expectReplaysMarked(h, 1);
    expectDropped(h, '1 tilraun');
  });

  it('a replay that 5xx answers exhaust is dropped, not parked', async () => {
    const h = makeHarness({ keyPolicies: DEFAULT_KEY_POLICIES });
    h.setFetchScript([h.fail500(), h.fail500(), h.fail500(), res(503, { error: 'unavailable' })]);
    await h.sr.attempt(KEY, '/api/x', { method: 'POST', body: BODY }).catch(() => {});
    await rounds(h, 3);
    expectReplaysMarked(h, 3);
    expectDropped(h, '3 tilraunir');
  });

  it('a replay that network failures exhaust is dropped, not parked', async () => {
    const h = makeHarness({ keyPolicies: DEFAULT_KEY_POLICIES });
    h.setFetchScript([netFail(), netFail(), netFail(), netFail()]);
    await h.sr.attempt(KEY, '/api/x', { method: 'POST', body: BODY }).catch(() => {});
    await rounds(h, 3);
    expectReplaysMarked(h, 3);
    expectDropped(h, '3 tilraunir');
  });
});

// [USER] 2026-12-11 (twice): every 'eftir N tilraunir' toast says 'tilraun' when there was one attempt. Each toast that
// can show one attempt is driven here with 1 and with 3, compared whole ('tilraun' is a prefix of 'tilraunir', so a
// substring test cannot tell them apart). The drop toast of a refused replay is the DEFAULT_KEY_POLICIES block's
// expectDropped above; the drop after network failures (retryOrKeep) runs only at 3 attempts, and its 3 is pinned by
// 'control: a key with no policy still drops a replay whose network failures exhaust the retries'.
describe("saveRetry toasts name one attempt in the singular: '1 tilraun' ([USER] 2026-12-11)", () => {
  const HOUR = 60 * 60 * 1000;
  const KEPT = (tried) =>
    `Vista mistókst eftir ${tried} — textinn var geymdur og birtist aftur í bútnum.`;
  const DROPPED = (tried) => `Vista mistókst eftir ${tried}. Vinsamlegast reyndu aftur.`;

  // The owner's page parks a stored item it will not replay (R6), with the item's own attempt count.
  const parkAtLoad = async (attempts) => {
    const clock = { t: 1_000_000 + 2 * HOUR };
    const store = new Map([
      [
        QUEUE_A,
        JSON.stringify([
          {
            key: 'seg:b/1/m:s1',
            url: '/api/x',
            options: { method: 'POST', body: 'T' },
            attempts,
            nextRetry: 0,
            createdAt: 1_000_000, // two hours ago: expired whatever its count
            qid: 'q1',
          },
        ]),
      ],
    ]);
    const h = makeHarness({
      clock,
      storage: store,
      keyPolicies: [{ prefix: 'seg:', parkRefused: true }],
    });
    await h.sr.processQueue();
    return h.toasts.map((t) => t.message);
  };

  it("the park toast of an item with one attempt says '1 tilraun'", async () => {
    expect(await parkAtLoad(1)).toEqual([KEPT('1 tilraun')]);
  });

  it("control: the same park toast of an item with three attempts says '3 tilraunir'", async () => {
    expect(await parkAtLoad(3)).toEqual([KEPT('3 tilraunir')]);
  });

  // A replay that fails with an error that is neither a network failure nor an answer (not a TypeError, no status) is
  // dropped by the replay's catch, with the attempt count it reached. A key with no policy.
  const failWithOtherError = async (fiveHundredsFirst) => {
    const h = makeHarness();
    h.setFetchScript([
      h.fail500(),
      ...Array.from({ length: fiveHundredsFirst }, () => h.fail500()),
      () => Promise.reject(new Error('x')),
    ]);
    await h.sr.attempt('loc:b/1/m:s1', '/api/x', { method: 'POST', body: 'T' }).catch(() => {});
    for (let round = 0; round <= fiveHundredsFirst; round++) {
      await h.fireAllTimers();
      await settle();
    }
    expect(h.queue()).toEqual([]);
    return h.toasts.at(-1).message;
  };

  it("the catch's drop toast after the first replay says '1 tilraun'", async () => {
    expect(await failWithOtherError(0)).toBe(DROPPED('1 tilraun'));
  });

  it("control: the same drop toast after the third replay says '3 tilraunir'", async () => {
    expect(await failWithOtherError(2)).toBe(DROPPED('3 tilraunir'));
  });
});

// The longest registered prefix decides a key's policy, whichever was registered first (plan Task 7: "longest prefix
// wins"). Both orders, so that neither "first match wins" nor "last registered wins" can pass.
describe('saveRetry setKeyPolicy: the longest matching prefix decides (plan Task 7)', () => {
  const BODY = JSON.stringify({ segmentId: 's1', editedContent: 'typed', clientActionId: 'a1' });
  const SHORT = ['seg:', { markReplayed: true }];
  const LONG = ['seg:b/1/m:', { parkRefused: true }];

  for (const [order, policies] of [
    ['shorter first', [SHORT, LONG]],
    ['longer first', [LONG, SHORT]],
  ]) {
    it(`a key under both prefixes takes the longer one's flags (${order})`, async () => {
      const h = makeHarness();
      for (const [prefix, policy] of policies) h.sr.setKeyPolicy(prefix, policy);
      h.setFetchScript([
        h.fail500(),
        h.fail500(),
        res(409, { error: 'conflict', message: 'm' }),
        res(409, { error: 'conflict', message: 'm' }),
      ]);
      await h.sr.attempt('seg:b/1/m:s1', '/api/x', { method: 'POST', body: BODY }).catch(() => {});
      await h.sr.attempt('seg:b/2/m:s1', '/api/y', { method: 'POST', body: BODY }).catch(() => {});
      await h.fireAllTimers();
      await settle();
      const replay = Object.fromEntries(h.fetchCalls.slice(2).map((c) => [c.url, c.options.body]));
      // Under the longer prefix: not marked (the longer has no markReplayed), and parked.
      expect(replay['/api/x']).toBe(BODY);
      expect(h.sr.takeParked('seg:b/1/m:').map((p) => [p.key, p.status])).toEqual([
        ['seg:b/1/m:s1', 409],
      ]);
      // Control, under the shorter prefix only: marked, and dropped.
      expect(JSON.parse(replay['/api/y']).replayed).toBe(true);
      expect(h.sr.takeParked('seg:')).toEqual([]);
      expect(h.queue()).toEqual([]);
    });
  }
});

// PR1 review C5: a live save that got a 5xx and whose replay then succeeded never reached its caller's success path,
// so the page wrote no echo on the row and its next save sent the stale displayed pair (a false STALE_DISPLAYED).
// onReplayed hands the key's owner the replay's answer. A key with no hook behaves exactly as before: its success
// never reads the body, and only the success branch calls the hook.
describe('saveRetry onReplayed: a successful replay hands its answer to the key owner (PR1 review C5)', () => {
  const BODY = JSON.stringify({ segmentId: 's1', editedContent: 'typed', clientActionId: 'a1' });
  const ECHO = {
    success: true,
    editId: 7,
    baseSha256: 'a'.repeat(64),
    displayedEditId: 7,
    displayedEditSha256: 'b'.repeat(64),
  };
  const ITEM = { key: 'seg:b/1/m:s1', url: '/api/x', body: BODY };
  const SUCCESS = { message: 'Vista tókst eftir endurtilraun', type: 'success' };
  const segPolicy = (extra) => ({ markReplayed: true, parkRefused: true, ...extra });

  it('calls the hook once with the queued item and the parsed answer; the toast and the emptied queue are as before', async () => {
    const seen = [];
    const h = makeHarness({ keyPolicies: DEFAULT_KEY_POLICIES });
    h.sr.setKeyPolicy('seg:', segPolicy({ onReplayed: (item, data) => seen.push([item, data]) }));
    h.setFetchScript([h.fail500(), res(200, ECHO)]);
    await h.sr.attempt(ITEM.key, ITEM.url, { method: 'POST', body: BODY }).catch(() => {});
    expect(seen).toEqual([]); // the live failure is the caller's to answer, never the hook's
    await h.fireAllTimers();
    await settle();
    expect(JSON.parse(h.fetchCalls[1].options.body).replayed).toBe(true); // control: it was a replay
    expect(seen).toEqual([[ITEM, ECHO]]); // the item carries the body as queued, not the replay's marked copy
    expect(h.queue()).toEqual([]);
    expect(h.toasts.at(-1)).toEqual(SUCCESS);
  });

  it('is not called when a replay is refused and parked, nor when a refused replay is dropped', async () => {
    const seen = [];
    const parked = [];
    const h = makeHarness();
    h.sr.setKeyPolicy(
      'seg:',
      segPolicy({ onReplayed: () => seen.push('seg'), onParked: (p) => parked.push(p.key) })
    );
    h.sr.setKeyPolicy('drop:', { onReplayed: () => seen.push('drop') }); // no parkRefused: today's toast-and-drop
    h.setFetchScript([
      h.fail500(),
      h.fail500(),
      res(409, { error: 'STALE_DISPLAYED', message: 'm' }),
      res(409, { error: 'conflict', message: 'm' }),
    ]);
    await h.sr.attempt('seg:b/1/m:s1', '/api/x', { method: 'POST', body: BODY }).catch(() => {});
    await h.sr.attempt('drop:b/1/m:s1', '/api/y', { method: 'POST', body: BODY }).catch(() => {});
    await h.fireAllTimers();
    await settle();
    expect(h.fetchCalls).toHaveLength(4); // control: both replays were answered
    expect(parked).toEqual(['seg:b/1/m:s1']);
    expect(h.toasts.at(-1).message).toMatch(/Vista mistókst eftir/); // the dropped one
    expect(seen).toEqual([]);
  });

  it('is not called for a 5xx or a network failure answered to a replay, and is called once when the next replay succeeds', async () => {
    const seen = [];
    const h = makeHarness();
    h.sr.setKeyPolicy('seg:', segPolicy({ onReplayed: (item, data) => seen.push(data) }));
    h.setFetchScript([
      h.fail500(),
      h.fail500(),
      () => Promise.reject(new TypeError('Failed to fetch')),
      res(200, ECHO),
    ]);
    await h.sr.attempt(ITEM.key, ITEM.url, { method: 'POST', body: BODY }).catch(() => {});
    await h.fireAllTimers(); // replay 1: 5xx, queued again
    await settle();
    expect(seen).toEqual([]);
    await h.fireAllTimers(); // replay 2: network failure, queued again
    await settle();
    expect(seen).toEqual([]);
    await h.fireAllTimers(); // replay 3: 200
    await settle();
    expect(h.fetchCalls).toHaveLength(4);
    expect(seen).toEqual([ECHO]);
  });

  it('is not called for a stale success: a newer save replaced the entry while the replay was in flight', async () => {
    const seen = [];
    const h = makeHarness();
    h.sr.setKeyPolicy('seg:', segPolicy({ onReplayed: (item, data) => seen.push(data) }));
    let resolveStale;
    const stale = new Promise((r) => (resolveStale = r));
    h.setFetchScript([h.fail500(), () => stale, h.fail500()]);
    await h.sr.attempt(ITEM.key, ITEM.url, { method: 'POST', body: 'V1' }).catch(() => {});
    await h.fireNext(); // the replay of V1 is in flight
    await h.sr.attempt(ITEM.key, ITEM.url, { method: 'POST', body: 'V2' }).catch(() => {});
    resolveStale({ ok: true, status: 200, json: () => Promise.resolve(ECHO) });
    await settle();
    expect(h.queue().map((q) => q.options.body)).toEqual(['V2']); // control: the newer entry stands
    expect(seen).toEqual([]);
  });

  it('a body that is not JSON reaches the hook as null; a hook that throws changes nothing', async () => {
    const seen = [];
    const h = makeHarness();
    h.sr.setKeyPolicy(
      'seg:',
      segPolicy({
        onReplayed: (item, data) => {
          seen.push([item.key, data]);
          throw new Error('owner failed');
        },
      })
    );
    h.setFetchScript([
      h.fail500(),
      h.fail500(),
      () =>
        Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.reject(new SyntaxError('html')),
        }),
      res(200, ECHO),
    ]);
    await h.sr.attempt('seg:b/1/m:s1', '/api/x', { method: 'POST', body: BODY }).catch(() => {});
    await h.sr.attempt('seg:b/1/m:s2', '/api/x', { method: 'POST', body: BODY }).catch(() => {});
    await h.fireAllTimers();
    await settle();
    expect(seen).toEqual([
      ['seg:b/1/m:s1', null],
      ['seg:b/1/m:s2', ECHO],
    ]);
    expect(h.queue()).toEqual([]);
    expect(h.toasts.filter((t) => t.type === 'success')).toEqual([SUCCESS, SUCCESS]);
    expect(h.toasts.filter((t) => t.type === 'error').map((t) => t.message)).toEqual([
      'Vista mistókst — reyni aftur...',
      'Vista mistókst — reyni aftur...',
    ]); // the two live failures, and nothing after them
  });

  it("control: a key with no hook succeeds as before and never reads the replay's body (DEFAULT_KEY_POLICIES, Pass 2 keys)", async () => {
    const seen = [];
    let reads = 0;
    const counted = () => () =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () => {
          reads++;
          return Promise.resolve(ECHO);
        },
      });
    const h = makeHarness({ keyPolicies: DEFAULT_KEY_POLICIES });
    h.sr.setKeyPolicy('seg:', segPolicy({ onReplayed: (item) => seen.push(item.key) }));
    h.setFetchScript([h.fail500(), h.fail500(), counted(), counted()]);
    for (const key of ['acc:b/1/m:s1', 'loc:b/1/m:s1']) {
      await h.sr.attempt(key, '/api/x', { method: 'POST', body: BODY }).catch(() => {});
    }
    await h.fireAllTimers();
    await settle();
    expect(h.fetchCalls).toHaveLength(4); // control: both replays were answered 200
    expect(reads).toBe(0);
    expect(seen).toEqual([]);
    expect(h.queue()).toEqual([]);
    expect(h.toasts.filter((t) => t.type === 'success')).toEqual([SUCCESS, SUCCESS]);
  });

  it('setKeyPolicy replaces the hook with the rest of the policy: a second call without onReplayed drops it', async () => {
    const seen = [];
    const h = makeHarness();
    h.sr.setKeyPolicy('seg:', segPolicy({ onReplayed: () => seen.push('first') }));
    h.sr.setKeyPolicy('seg:', segPolicy());
    h.setFetchScript([h.fail500(), res(200, ECHO)]);
    await h.sr.attempt(ITEM.key, ITEM.url, { method: 'POST', body: BODY }).catch(() => {});
    await h.fireAllTimers();
    await settle();
    expect(h.toasts.at(-1)).toEqual(SUCCESS); // control: the replay succeeded
    expect(seen).toEqual([]);
  });
});

describe("saveRetry keeps each person's queue (§C218)", () => {
  const item = (over = {}) => ({
    key: 'seg:k1',
    url: '/api/replay-me',
    options: { method: 'POST', body: 'A-TEXT' },
    attempts: 1,
    nextRetry: 0,
    createdAt: 1_000_000,
    qid: 'q1',
    ...over,
  });
  const plant = (store, key, items) => store.set(key, JSON.stringify(items));

  it("a page loaded as B does not replay A's queued save", async () => {
    const store = new Map();
    plant(store, QUEUE_A, [item()]);
    // Owner and cookie agree, as on a real page loaded as B: only the per-person key keeps A's save from B.
    const h = makeHarness({ owner: 'B', signedIn: () => 'B', storage: store });
    await h.sr.processQueue();
    await h.fireAllTimers();
    expect(h.fetchCalls).toHaveLength(0);
    expect(JSON.parse(store.get(QUEUE_A))).toHaveLength(1);
  });

  it('control: the same storage loaded as A replays the save once', async () => {
    const store = new Map();
    plant(store, QUEUE_A, [item()]);
    const h = makeHarness({ owner: 'A', storage: store });
    await h.sr.processQueue();
    await h.fireAllTimers();
    expect(h.fetchCalls.map((c) => c.url)).toEqual(['/api/replay-me']);
  });

  it('a running timer does not replay once someone else is signed in', async () => {
    let who = 'A';
    const h = makeHarness({ signedIn: () => who });
    h.setFetchScript([h.fail500()]);
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'T' }).catch(() => {});
    who = 'B';
    await h.fireAllTimers();
    expect(h.fetchCalls).toHaveLength(1); // only the first attempt
    expect(h.queue()).toHaveLength(1);
    expect(h.timers.size).toBe(0);
  });

  it('control: with the owner still signed in the replay fetch happens', async () => {
    const h = makeHarness();
    h.setFetchScript([h.fail500()]);
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'T' }).catch(() => {});
    await h.fireAllTimers();
    expect(h.fetchCalls).toHaveLength(2);
  });

  it('once stopped, a later failed save queues nothing and later replays do nothing', async () => {
    let who = 'A';
    const h = makeHarness({ signedIn: () => who });
    h.setFetchScript([h.fail500()]);
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'T' }).catch(() => {});
    who = 'B';
    await h.fireAllTimers(); // stops the instance
    h.setFetchScript([h.fail500()]);
    await expect(
      h.sr.attempt('seg:k2', '/api/x', { method: 'POST', body: 'T2' })
    ).rejects.toThrow();
    expect(h.queue().map((q) => q.key)).toEqual(['seg:k1']); // k2 was not queued
    expect(h.timers.size).toBe(0);
  });

  // R5: an unknown answer (the lookup failed: undefined, or a rejection) is not a change of person. That replay
  // sends nothing and counts as one failed attempt, as a network failure does, so the outage that queued the save
  // (which takes /api/auth/me down with it) neither switches the queue off nor loses the text.
  const netFail = () => () => Promise.reject(new TypeError('Failed to fetch'));
  const EXHAUSTED =
    'Vista mistókst eftir 3 tilraunir — textinn var geymdur og birtist aftur í bútnum.';
  const PARKED_T = {
    key: 'seg:k1',
    url: '/api/x',
    body: 'T',
    status: null,
    code: null,
    message: null,
    parkedAt: 1_000_000,
  };
  const parkSeg = (seen) => [{ prefix: 'seg:', parkRefused: true, onParked: (p) => seen.push(p) }];

  it('an unknown answer sends nothing, retries with the backoff, and parks the text when the attempts run out (R5)', async () => {
    const seen = [];
    const h = makeHarness({ keyPolicies: parkSeg(seen), signedIn: () => undefined });
    h.setFetchScript([netFail()]); // the outage: the save fails, and so does every lookup
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'T' }).catch(() => {});
    for (const [attempts, delay] of [
      [2, 2000],
      [3, 4000],
    ]) {
      await h.fireAllTimers();
      await settle();
      expect(h.fetchCalls).toHaveLength(1); // only the live attempt: nothing is sent while the answer is unknown
      expect(h.queue().map((q) => q.attempts)).toEqual([attempts]);
      expect([...h.timers.values()].map((t) => t.delay)).toEqual([delay]);
    }
    await h.fireAllTimers(); // the third unknown answer: no attempt left
    await settle();
    expect(h.fetchCalls).toHaveLength(1); // never sent
    expect(h.queue()).toEqual([]);
    expect(h.timers.size).toBe(0);
    expect(h.toasts.at(-1).message).toBe(EXHAUSTED);
    expect(seen).toEqual([PARKED_T]);
    expect(h.sr.takeParked('seg:k1', { exact: true })).toEqual([PARKED_T]);
  });

  it('control: the same outage with the owner answering sends every replay and parks after exhaustion', async () => {
    const seen = [];
    const h = makeHarness({ keyPolicies: parkSeg(seen) });
    h.setFetchScript([netFail(), netFail(), netFail(), netFail()]);
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'T' }).catch(() => {});
    for (let round = 0; round < 3; round++) {
      await h.fireAllTimers();
      await settle();
    }
    expect(h.fetchCalls.map((c) => c.options.body)).toEqual(['T', 'T', 'T', 'T']);
    expect(h.queue()).toEqual([]);
    expect(h.toasts.at(-1).message).toBe(EXHAUSTED);
    expect(seen).toEqual([PARKED_T]);
  });

  it('an unknown answer, then the owner on the next fire: the replay is sent then (R5)', async () => {
    // The first answer is the queue's own ask (R14): the owner, so the save is queued.
    const answers = ['A', undefined, 'A'];
    const h = makeHarness({ signedIn: () => answers.shift() });
    h.setFetchScript([h.fail500(), h.ok()]);
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'T' }).catch(() => {});
    await h.fireAllTimers();
    await settle();
    expect(h.fetchCalls).toHaveLength(1);
    expect(h.queue().map((q) => q.attempts)).toEqual([2]);
    await h.fireAllTimers();
    await settle();
    expect(h.fetchCalls.map((c) => c.options.body)).toEqual(['T', 'T']);
    expect(h.queue()).toEqual([]);
    expect(h.toasts.at(-1)).toEqual({ message: 'Vista tókst eftir endurtilraun', type: 'success' });
  });

  it('a lookup that rejects is an unknown answer too: nothing is sent, the replay waits, the queue stays on (R5)', async () => {
    const h = makeHarness({ signedIn: () => Promise.reject(new Error('auth/me down')) });
    h.setFetchScript([h.fail500()]);
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'T' }).catch(() => {});
    await h.fireAllTimers();
    await settle();
    expect(h.fetchCalls).toHaveLength(1);
    expect(h.queue().map((q) => [q.key, q.attempts])).toEqual([['seg:k1', 2]]);
    expect(h.timers.size).toBe(1);
    // Not stopped: a later failed save is still queued.
    h.setFetchScript([h.fail500()]);
    await h.sr.attempt('seg:k2', '/api/x', { method: 'POST', body: 'T2' }).catch(() => {});
    expect(h.queue().map((q) => q.key)).toEqual(['seg:k1', 'seg:k2']);
  });

  it('signed out (null) is a definitive answer: the instance stops and leaves the item for its owner (R5)', async () => {
    let who = 'A'; // the owner while the save is queued (R14), nobody when its replay asks
    const h = makeHarness({ signedIn: () => who });
    h.setFetchScript([h.fail500()]);
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'T' }).catch(() => {});
    who = null;
    await h.fireAllTimers();
    await settle();
    expect(h.fetchCalls).toHaveLength(1);
    expect(h.timers.size).toBe(0); // stopped, not rescheduled (an unknown answer leaves a timer)
    expect(h.queue().map((q) => [q.key, q.attempts])).toEqual([['seg:k1', 1]]); // storage untouched
    h.setFetchScript([h.fail500()]);
    const err = await h.sr
      .attempt('seg:k2', '/api/x', { method: 'POST', body: 'T2' })
      .catch((e) => e);
    expect(h.sr.isRetryable(err)).toBe(false);
    expect(h.queue().map((q) => q.key)).toEqual(['seg:k1']);
  });

  // MUT-F7 / SQ-F5: with two keys and only the first timer fired, the second timer can only be gone if the stop
  // cleared it. The harness's fireAllTimers empties its map before firing, so one key could not show this.
  it('a stop clears every pending timer: the second key never fires, and processQueue does nothing after it', async () => {
    let who = 'A';
    const h = makeHarness({ signedIn: () => who });
    h.setFetchScript([h.fail500(), h.fail500()]);
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'T1' }).catch(() => {});
    await h.sr.attempt('seg:k2', '/api/x', { method: 'POST', body: 'T2' }).catch(() => {});
    expect(h.timers.size).toBe(2);
    who = 'B';
    await h.fireNext(); // k1's timer: the answer names B
    expect(h.timers.size).toBe(0); // k2's timer was cleared by the stop
    await h.fireAllTimers();
    await settle();
    expect(h.fetchCalls.map((c) => c.options.body)).toEqual(['T1', 'T2']); // the live attempts only
    const toastsBefore = h.toasts.length;
    await h.sr.processQueue();
    expect(h.timers.size).toBe(0);
    expect(h.toasts.length).toBe(toastsBefore); // no 'Reyni að vista …'
    expect(h.queue().map((q) => q.key)).toEqual(['seg:k1', 'seg:k2']);
  });

  it("control: with the owner still answering, the second key's timer survives the first replay and fires", async () => {
    const h = makeHarness();
    h.setFetchScript([h.fail500(), h.fail500(), h.ok(), h.ok()]);
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'T1' }).catch(() => {});
    await h.sr.attempt('seg:k2', '/api/x', { method: 'POST', body: 'T2' }).catch(() => {});
    await h.fireNext();
    expect(h.timers.size).toBe(1);
    await h.fireAllTimers();
    await settle();
    expect(h.fetchCalls.map((c) => c.options.body)).toEqual(['T1', 'T2', 'T1', 'T2']);
  });

  it('a parked save is taken only by its owner', async () => {
    const store = new Map();
    const a = makeHarness({ owner: 'A', storage: store });
    a.sr.setKeyPolicy('seg:', { parkRefused: true });
    a.setFetchScript([a.fail500(), a.fail500()]);
    await a.sr.attempt('seg:b/1/m:s1', '/api/x', { method: 'POST', body: 'T' }).catch(() => {});
    // a 4xx answer to the replay parks it
    a.setFetchScript([
      () =>
        Promise.resolve({
          ok: false,
          status: 409,
          json: () => Promise.resolve({ error: 'conflict' }),
        }),
    ]);
    await a.fireAllTimers();
    await new Promise((r) => setTimeout(r, 0));
    expect(store.has(PARKED_A)).toBe(true);

    const b = makeHarness({ owner: 'B', storage: store });
    await b.ready(); // B's page knows B: its empty take comes from the key, not from an unknown owner
    expect(b.sr.takeParked('seg:')).toEqual([]);
    expect(a.sr.takeParked('seg:').map((p) => p.key)).toEqual(['seg:b/1/m:s1']);
  });

  it('a pre-change bare saveRetryQueue is never replayed', async () => {
    const store = new Map();
    plant(store, 'saveRetryQueue', [item()]);
    const h = makeHarness({ owner: 'A', storage: store });
    await h.sr.processQueue();
    await h.fireAllTimers();
    expect(h.fetchCalls).toHaveLength(0);
    expect(JSON.parse(store.get('saveRetryQueue'))).toHaveLength(1);
  });

  it('with no one signed in, nothing is queued', async () => {
    const h = makeHarness({ owner: null });
    h.setFetchScript([h.fail500()]);
    await expect(h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'T' })).rejects.toThrow();
    expect([...h.store.keys()].filter((k) => k.startsWith('saveRetry'))).toEqual([]);
    expect(h.timers.size).toBe(0);
  });

  it('a failed first lookup does not switch queueing off', async () => {
    let who = null;
    const h = makeHarness({ owner: () => who });
    h.setFetchScript([h.fail500(), h.fail500()]);
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'T' }).catch(() => {});
    expect(h.store.size).toBe(0);
    who = 'A';
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'T' }).catch(() => {});
    expect([...h.store.keys()]).toEqual(['saveRetryQueue:u=A:']);
  });

  // MUT-F2: the real helper knows no id until ready() has resolved, so each step that needs the owner must wait
  // for it. A deferred ready() shows the wait: nothing happens before it resolves, and the work happens after.
  const deferred = () => {
    let resolve;
    const promise = new Promise((r) => (resolve = r));
    return { promise, resolve };
  };

  it('processQueue replays only once ready() has resolved', async () => {
    const store = new Map();
    plant(store, QUEUE_A, [item()]);
    const gate = deferred();
    const h = makeHarness({ storage: store, ready: () => gate.promise });
    const run = h.sr.processQueue();
    await settle();
    expect(h.timers.size).toBe(0);
    expect(h.fetchCalls).toHaveLength(0);
    gate.resolve('A');
    await run;
    expect(h.timers.size).toBe(1);
    await h.fireAllTimers();
    await settle();
    expect(h.fetchCalls.map((c) => c.url)).toEqual(['/api/replay-me']);
  });

  it('a failed save is queued under the owner only once ready() has resolved', async () => {
    const gate = deferred();
    const h = makeHarness({ ready: () => gate.promise });
    h.setFetchScript([h.fail500()]);
    const result = h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'T' }).catch((e) => e);
    await settle();
    expect([...h.store.keys()]).toEqual([]);
    expect(h.timers.size).toBe(0);
    gate.resolve('A');
    const err = await result;
    expect(err.message).toMatch(/reyni aftur/);
    expect([...h.store.keys()]).toEqual([QUEUE_A]);
    expect(h.queue().map((q) => q.options.body)).toEqual(['T']);
  });

  // MUT-F3 / SQ-F4: the lookup is a network round-trip, so a newer save can land while it is in flight. The entry
  // must be read again after the answer, or the replay sends the old body after the newer one.
  it('a newer save made while the replay waits for its lookup wins: the old body is never sent', async () => {
    const lookup = deferred();
    // The queue's own ask (R14) is answered at once, as the owner; the replay's ask waits for `lookup`.
    let asks = 0;
    const h = makeHarness({ signedIn: () => (asks++ === 0 ? 'A' : lookup.promise) });
    h.setFetchScript([h.fail500(), h.ok()]);
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'OLD' }).catch(() => {});
    const firing = h.fireNext(); // the lookup is pending: the timer's callback cannot finish yet
    await settle();
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'NEW' }); // succeeds; purges OLD's entry
    lookup.resolve('A');
    await firing;
    await settle();
    expect(h.fetchCalls.map((c) => c.options.body)).toEqual(['OLD', 'NEW']);
    expect(h.queue()).toEqual([]);
  });

  // The unknown-answer arm (R5) sits behind the same re-check: a purged entry is not requeued.
  it('a newer save made while the lookup is in flight wins when the answer is unknown too: nothing is requeued', async () => {
    const lookup = deferred();
    // The queue's own ask (R14) is answered at once, as the owner; the replay's ask waits for `lookup`.
    let asks = 0;
    const h = makeHarness({ signedIn: () => (asks++ === 0 ? 'A' : lookup.promise) });
    h.setFetchScript([h.fail500(), h.ok()]);
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'OLD' }).catch(() => {});
    const firing = h.fireNext();
    await settle();
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'NEW' }); // succeeds; purges OLD's entry
    lookup.resolve(undefined);
    await firing;
    await settle();
    expect(h.fetchCalls.map((c) => c.options.body)).toEqual(['OLD', 'NEW']);
    expect(h.queue()).toEqual([]);
    expect(h.timers.size).toBe(0);
  });

  it('control: with nothing in between, the replay is sent once the lookup answers', async () => {
    const lookup = deferred();
    // The queue's own ask (R14) is answered at once, as the owner; the replay's ask waits for `lookup`.
    let asks = 0;
    const h = makeHarness({ signedIn: () => (asks++ === 0 ? 'A' : lookup.promise) });
    h.setFetchScript([h.fail500(), h.ok()]);
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'OLD' }).catch(() => {});
    const firing = h.fireNext();
    await settle();
    expect(h.fetchCalls).toHaveLength(1); // still waiting for the answer
    lookup.resolve('A');
    await firing;
    await settle();
    expect(h.fetchCalls.map((c) => c.options.body)).toEqual(['OLD', 'OLD']);
    expect(h.queue()).toEqual([]);
  });

  // R6 (LOSS-F1): the owner's page never silently drops the owner's queued text. An item out of attempts, or older
  // than an hour, is never replayed (an old body must not overwrite newer work); under a keep-the-text policy it is
  // parked with the exhausted wording. A key with no such policy is dropped, as before.
  const HOUR = 60 * 60 * 1000;
  const lateClock = () => ({ t: 1_000_000 + HOUR + 1 }); // item()'s createdAt is then an hour and 1 ms ago

  it("the owner's page parks an item out of attempts and one older than an hour, and sends neither (R6)", async () => {
    const clock = lateClock();
    const store = new Map();
    plant(store, QUEUE_A, [
      item({ key: 'seg:b/1/m:s1', qid: 'q1', attempts: 3, createdAt: clock.t - 1000 }),
      item({ key: 'seg:b/1/m:s2', qid: 'q2', attempts: 1 }),
    ]);
    const seen = [];
    const h = makeHarness({
      clock,
      storage: store,
      keyPolicies: [{ prefix: 'seg:', parkRefused: true, onParked: (p) => seen.push(p.key) }],
    });
    await h.sr.processQueue();
    await h.fireAllTimers();
    await settle();
    expect(h.fetchCalls).toHaveLength(0);
    expect(h.queue()).toEqual([]);
    expect(seen).toEqual(['seg:b/1/m:s1', 'seg:b/1/m:s2']);
    expect(
      h.sr.takeParked('seg:').map((p) => [p.key, p.url, p.body, p.status, p.code, p.parkedAt])
    ).toEqual([
      ['seg:b/1/m:s1', '/api/replay-me', 'A-TEXT', null, null, clock.t],
      ['seg:b/1/m:s2', '/api/replay-me', 'A-TEXT', null, null, clock.t],
    ]);
    expect(h.toasts.map((t) => t.message)).toHaveLength(2);
    expect(h.toasts[0].message).toBe(EXHAUSTED); // the item out of attempts
    expect(h.toasts[1].message).toMatch(/textinn var geymdur/); // the old one, with its own count
  });

  it('control: with no keep-the-text policy the same two items are dropped, as before (R6)', async () => {
    const clock = lateClock();
    const store = new Map();
    plant(store, QUEUE_A, [
      item({ key: 'loc:b/1/m:s1', qid: 'q1', attempts: 3, createdAt: clock.t - 1000 }),
      item({ key: 'loc:b/1/m:s2', qid: 'q2', attempts: 1 }),
    ]);
    const h = makeHarness({
      clock,
      storage: store,
      keyPolicies: [{ prefix: 'seg:', parkRefused: true }],
    });
    await h.sr.processQueue();
    await h.fireAllTimers();
    await settle();
    expect(h.fetchCalls).toHaveLength(0);
    expect(h.queue()).toEqual([]);
    expect(h.sr.takeParked('loc:')).toEqual([]);
    expect(store.has(PARKED_A)).toBe(false);
    expect(h.toasts).toEqual([]);
  });

  it('control: a fresh item under the same policy is replayed, not parked (R6)', async () => {
    const clock = lateClock();
    const store = new Map();
    plant(store, QUEUE_A, [item({ key: 'seg:b/1/m:s3', attempts: 1, createdAt: clock.t - 1000 })]);
    const h = makeHarness({
      clock,
      storage: store,
      keyPolicies: [{ prefix: 'seg:', parkRefused: true }],
    });
    await h.sr.processQueue();
    await h.fireAllTimers();
    await settle();
    expect(h.fetchCalls.map((c) => c.url)).toEqual(['/api/replay-me']);
    expect(h.queue()).toEqual([]);
    expect(h.sr.takeParked('seg:')).toEqual([]);
  });

  // R8 (NF-2): the drafts' 7-day window bounds the queue too. An item created more than 7 days ago is dropped at
  // load: not parked, no toast, no onParked. A younger expired item is parked as R6 says.
  const loadAged = async (age) => {
    const clock = { t: 1_000_000 + age }; // item()'s createdAt is 1_000_000, so the item is `age` old
    const store = new Map();
    plant(store, QUEUE_A, [item({ key: 'seg:b/1/m:s1' })]); // attempts 1: expired by its age alone
    const seen = [];
    const h = makeHarness({
      clock,
      storage: store,
      keyPolicies: [{ prefix: 'seg:', parkRefused: true, onParked: (p) => seen.push(p.key) }],
    });
    await h.sr.processQueue();
    await h.fireAllTimers();
    await settle();
    return { h, seen };
  };

  it('an item created 8 days ago is dropped at load: not parked, no toast, no onParked (R8)', async () => {
    const { h, seen } = await loadAged(8 * DAY);
    expect(h.fetchCalls).toHaveLength(0);
    expect(h.queue()).toEqual([]);
    expect(h.sr.takeParked('seg:')).toEqual([]);
    expect(h.toasts).toEqual([]);
    expect(seen).toEqual([]);
  });

  it('control: an item created 2 hours ago is parked, as R6 says (R8)', async () => {
    const { h, seen } = await loadAged(2 * HOUR);
    expect(h.fetchCalls).toHaveLength(0);
    expect(h.queue()).toEqual([]);
    expect(h.sr.takeParked('seg:').map((p) => [p.key, p.body])).toEqual([
      ['seg:b/1/m:s1', 'A-TEXT'],
    ]);
    expect(h.toasts.map((t) => t.message)).toEqual([expect.stringMatching(/textinn var geymdur/)]);
    expect(seen).toEqual(['seg:b/1/m:s1']);
  });

  // R9 (CAP-F1): a park whose write did not reach storage keeps the item queued, and the page does not say the text
  // was kept: only the storage-full toast shows, and the owner's hook is not called. This storage refuses writes to
  // the parked list only, as a full localStorage refuses the larger value while the smaller queue still fits.
  class ParkedListFull extends Map {
    full = true;
    set(k, v) {
      if (this.full && k === PARKED_A) {
        throw Object.assign(new Error('quota'), { name: 'QuotaExceededError' });
      }
      return super.set(k, v);
    }
  }
  const STORAGE_FULL = 'Geymsla í vafra er full — endurtilraunir gætu glatast.';
  const KEPT = /textinn var geymdur/;

  const loadExhausted = async (store) => {
    if (!store.has(QUEUE_A)) plant(store, QUEUE_A, [item({ key: 'seg:b/1/m:s1', attempts: 3 })]);
    const seen = [];
    const h = makeHarness({
      storage: store,
      keyPolicies: [{ prefix: 'seg:', parkRefused: true, onParked: (p) => seen.push(p.key) }],
    });
    await h.sr.processQueue();
    await h.fireAllTimers();
    await settle();
    return { h, seen };
  };

  it("processQueue: a park that cannot be written keeps the owner's exhausted item queued and unsent, with no 'kept' toast and no hook (R9)", async () => {
    const store = new ParkedListFull();
    const { h, seen } = await loadExhausted(store);
    expect(h.fetchCalls).toHaveLength(0); // not replayed on this load
    expect(h.queue().map((q) => [q.key, q.attempts, q.options.body])).toEqual([
      ['seg:b/1/m:s1', 3, 'A-TEXT'],
    ]);
    expect(store.has(PARKED_A)).toBe(false);
    expect(h.toasts.map((t) => t.message)).toEqual([STORAGE_FULL]);
    expect(seen).toEqual([]);
    // The next load, with room, parks it: keeping it queued is what lets it be kept at all.
    store.full = false;
    const next = await loadExhausted(store);
    expect(next.h.queue()).toEqual([]);
    expect(next.h.sr.takeParked('seg:').map((p) => [p.key, p.body])).toEqual([
      ['seg:b/1/m:s1', 'A-TEXT'],
    ]);
    expect(next.seen).toEqual(['seg:b/1/m:s1']);
  });

  it('control: with storage that takes the write, the same item is parked, the queue empties, the toast shows and the hook runs (R9)', async () => {
    const { h, seen } = await loadExhausted(new Map());
    expect(h.fetchCalls).toHaveLength(0);
    expect(h.queue()).toEqual([]);
    expect(h.sr.takeParked('seg:').map((p) => p.key)).toEqual(['seg:b/1/m:s1']);
    expect(h.toasts.map((t) => t.message)).toEqual([EXHAUSTED]);
    expect(seen).toEqual(['seg:b/1/m:s1']);
  });

  // The same pair for retryOrKeep's park branch: an unknown answer (R5) on every fire exhausts the attempts.
  const exhaustUnknown = async (store) => {
    const seen = [];
    const h = makeHarness({
      storage: store,
      keyPolicies: parkSeg(seen),
      signedIn: () => undefined,
    });
    h.setFetchScript([netFail()]);
    await h.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'T' }).catch(() => {});
    for (let round = 0; round < 3; round++) {
      await h.fireAllTimers();
      await settle();
    }
    return { h, seen };
  };

  it("retryOrKeep: when the attempts run out and the park cannot be written, the item stays queued, with no 'kept' toast and no hook (R9, R5)", async () => {
    const store = new ParkedListFull();
    const { h, seen } = await exhaustUnknown(store);
    expect(h.fetchCalls).toHaveLength(1); // only the live attempt
    expect(h.queue().map((q) => [q.key, q.attempts, q.options.body])).toEqual([['seg:k1', 3, 'T']]);
    expect(h.timers.size).toBe(0);
    expect(store.has(PARKED_A)).toBe(false);
    expect(h.toasts.filter((t) => KEPT.test(t.message))).toEqual([]);
    expect(h.toasts.at(-1).message).toBe(STORAGE_FULL);
    expect(seen).toEqual([]);
  });

  it('control: the same with storage that takes the write: parked, the queue empty, the kept toast, the hook (R9, R5)', async () => {
    const { h, seen } = await exhaustUnknown(new Map());
    expect(h.fetchCalls).toHaveLength(1);
    expect(h.queue()).toEqual([]);
    expect(h.timers.size).toBe(0);
    expect(h.sr.takeParked('seg:k1', { exact: true })).toEqual([PARKED_T]);
    expect(h.toasts.at(-1).message).toBe(EXHAUSTED);
    expect(seen).toEqual([PARKED_T]);
  });

  // R7 (MUT-F5 / SQ-F3 / MUT-F8): a failed save that is NOT queued says so and is not retryable, on the network
  // branch and the 5xx branch alike, so the editor's alert shows and the pane keeps the text.
  const NOT_QUEUED = 'Vista mistókst. Vinsamlegast reyndu aftur.';
  const failures = [
    ['a network failure', () => netFail()],
    ['a 5xx', (h) => h.fail500()],
  ];
  const causes = [
    ['nobody is signed in', async () => makeHarness({ owner: null })],
    [
      'the instance has stopped',
      async () => {
        let who = 'A';
        const h = makeHarness({ signedIn: () => who });
        h.setFetchScript([h.fail500()]);
        await h.sr.attempt('seg:k0', '/api/x', { method: 'POST', body: 'T0' }).catch(() => {});
        who = 'B';
        await h.fireAllTimers();
        await settle();
        return h;
      },
    ],
  ];
  for (const [cause, setup] of causes) {
    for (const [branch, failure] of failures) {
      it(`${cause}: ${branch} is refused, not retryable, with the R7 message, and nothing is queued`, async () => {
        const h = await setup();
        const before = [...h.store.entries()];
        h.setFetchScript([failure(h)]);
        const err = await h.sr
          .attempt('seg:k1', '/api/x', { method: 'POST', body: 'T' })
          .catch((e) => e);
        expect(err.message).toBe(NOT_QUEUED);
        expect(h.sr.isRetryable(err)).toBe(false);
        expect([...h.store.entries()]).toEqual(before); // nothing queued or parked
        expect(h.timers.size).toBe(0);
      });
    }
  }
  for (const [branch, failure] of failures) {
    it(`control: with the owner known and not stopped, ${branch} is queued and says it will retry`, async () => {
      const h = makeHarness();
      h.setFetchScript([failure(h)]);
      const err = await h.sr
        .attempt('seg:k1', '/api/x', { method: 'POST', body: 'T' })
        .catch((e) => e);
      expect(h.queue().map((q) => q.key)).toEqual(['seg:k1']);
      expect(h.timers.size).toBe(1);
      expect(err.message).not.toBe(NOT_QUEUED);
      // §C307 A2: queued, so the queue's own notice says it, and the page adds no error of its own (isRetryable).
      expect(h.sr.isRetryable(err)).toBe(true);
      if (branch !== 'a network failure') expect(err.message).toMatch(/reyni aftur/);
    });
  }

  // SQ-F2 / WRONG-F2 / MUT-F6: processQueue never rejects, whatever storage or ready() does.
  for (const raw of ['null', '[null]', '"ab"']) {
    it(`processQueue resolves when the stored queue is ${raw}, and when the parked list is`, async () => {
      for (const key of [QUEUE_A, PARKED_A]) {
        const store = new Map([[key, raw]]);
        const h = makeHarness({ storage: store });
        await expect(h.sr.processQueue()).resolves.toBeUndefined();
        expect(h.fetchCalls).toHaveLength(0);
        expect(h.sr.takeParked('seg:')).toEqual([]);
      }
    });
  }

  it('a corrupt element costs nothing beside it: the valid item is still replayed', async () => {
    const store = new Map([[QUEUE_A, JSON.stringify([null, 'ab', { key: 7 }, item()])]]);
    const h = makeHarness({ storage: store });
    await h.sr.processQueue();
    await h.fireAllTimers();
    await settle();
    expect(h.fetchCalls.map((c) => c.url)).toEqual(['/api/replay-me']);
  });

  it('processQueue resolves when ready() throws or rejects', async () => {
    for (const ready of [
      () => {
        throw new Error('no helper');
      },
      () => Promise.reject(new Error('lookup failed')),
    ]) {
      const h = makeHarness({ ready });
      await expect(h.sr.processQueue()).resolves.toBeUndefined();
    }
  });

  // D11 ([USER] 2026-12-12): the load-time retry toast is singular for exactly one item (N === 1), plural otherwise.
  const loadToastText = async (items) => {
    const store = new Map([[QUEUE_A, JSON.stringify(items)]]);
    const h = makeHarness({ storage: store });
    await h.sr.processQueue();
    await h.fireAllTimers();
    await settle();
    return h.toasts.filter((t) => t.type === 'info').map((t) => t.message);
  };

  it('the load-time retry toast for one queued item reads "1 óvistaða breytingu" (D11)', async () => {
    expect(await loadToastText([item()])).toEqual(['Reyni að vista 1 óvistaða breytingu...']);
  });

  it('control: the load-time retry toast for two queued items stays plural (D11)', async () => {
    expect(
      await loadToastText([item({ key: 'seg:k1' }), item({ key: 'seg:k2', qid: 'q2' })])
    ).toEqual(['Reyni að vista 2 óvistaðar breytingar...']);
  });

  // The guard must hold for a throw inside the run too (mutant v: the old two-argument .then). Each park has its own
  // guard now (R10), so the throw that reaches the run's guard comes after the parks: with a toast that throws on
  // every call, the park's toast throws inside its own guard (the item is kept queued), and then the replay notice
  // throws out of the run itself.
  it('processQueue never rejects when parking throws and the run throws after it, and the items stay queued', async () => {
    const store = new Map([
      [
        QUEUE_A,
        JSON.stringify([item({ key: 'seg:k1', attempts: 3 }), item({ key: 'seg:k2', qid: 'q2' })]),
      ],
    ]);
    const h = makeHarness({
      storage: store,
      keyPolicies: [{ prefix: 'seg:', parkRefused: true }],
      toastThrows: () => true,
    });
    await expect(h.sr.processQueue()).resolves.toBeUndefined();
    expect(h.queue().map((q) => q.key)).toEqual(['seg:k1', 'seg:k2']);
    // Control: the run got past the parks to the replay notice, so that throw came from the run itself.
    expect(h.toasts.map((t) => t.message)).toEqual([
      EXHAUSTED,
      expect.stringMatching(/^Reyni að vista 1 /),
    ]);
  });

  // R10 (NF-1 / CAP-F2): one bad element costs nothing beside it. An element with no options is not a queue item
  // (park and the replay both read its options), so loadQueue skips it and the next rewrite drops it.
  const GOOD = item({ key: 'seg:good', options: { method: 'POST', body: 'GOOD' } });
  const loadQueueOf = async (elements) => {
    const store = new Map([[QUEUE_A, JSON.stringify(elements)]]);
    const h = makeHarness({ storage: store, keyPolicies: [{ prefix: 'seg:', parkRefused: true }] });
    await expect(h.sr.processQueue()).resolves.toBeUndefined();
    const rewritten = h.queue().map((q) => q.key);
    await h.fireAllTimers();
    await settle();
    return { h, rewritten };
  };

  it('an element with no options beside a fresh item: processQueue resolves, the element is dropped, the fresh item replays (R10)', async () => {
    const { h, rewritten } = await loadQueueOf([
      { key: 'seg:bad', attempts: 3, createdAt: 1_000_000 },
      GOOD,
    ]);
    expect(rewritten).toEqual(['seg:good']); // the rewrite left out the element, not the item
    expect(h.fetchCalls.map((c) => c.options.body)).toEqual(['GOOD']);
  });

  it('control: the fresh item alone replays with the same one fetch (R10)', async () => {
    const { h, rewritten } = await loadQueueOf([GOOD]);
    expect(rewritten).toEqual(['seg:good']);
    expect(h.fetchCalls.map((c) => c.options.body)).toEqual(['GOOD']);
  });

  // A park that throws is guarded on its own: that item stays queued and is not replayed, and the run goes on (the
  // next park, the queue rewrite, the parked-list sweep, the replays). The trigger is the item's 'kept' toast,
  // which names its attempt count: 'seg:throws' is expired at 1 attempt, 'seg:parks' is out of attempts at 3.
  const loadWithThrowingPark = async (throwing) => {
    const clock = { t: 1_000_000 + 2 * HOUR };
    const store = new Map([
      [
        QUEUE_A,
        JSON.stringify([
          item({ key: 'seg:throws', qid: 'q1' }), // created 2 hours ago: expired
          item({ key: 'seg:parks', qid: 'q2', attempts: 3, createdAt: clock.t - 1000 }),
          item({
            key: 'seg:fresh',
            qid: 'q3',
            createdAt: clock.t - 1000,
            options: { method: 'POST', body: 'FRESH' },
          }),
        ]),
      ],
      [
        PARKED_A,
        JSON.stringify([
          { key: 'seg:old', url: '/api/x', body: 'OLD', parkedAt: clock.t - 8 * DAY },
        ]),
      ],
    ]);
    const seen = [];
    const h = makeHarness({
      clock,
      storage: store,
      keyPolicies: [{ prefix: 'seg:', parkRefused: true, onParked: (p) => seen.push(p.key) }],
      // The count, not its word: the word for one attempt changed ([USER] 2026-12-11), the trigger must not.
      toastThrows: throwing ? (m) => /eftir 1 /.test(m) : undefined,
    });
    await expect(h.sr.processQueue()).resolves.toBeUndefined();
    await h.fireAllTimers();
    await settle();
    return { h, seen };
  };

  it('a park that throws for one item: the fresh item still replays, the next item is parked, the sweep runs, and the throwing one stays queued (R10)', async () => {
    const { h, seen } = await loadWithThrowingPark(true);
    expect(h.fetchCalls.map((c) => c.options.body)).toEqual(['FRESH']);
    expect(h.queue().map((q) => [q.key, q.attempts])).toEqual([['seg:throws', 1]]);
    expect(seen).toEqual(['seg:parks']); // its toast threw before its hook
    // The 8-day-old parked item was swept. The throwing item's parked copy was written before its toast threw, so
    // it is parked too; it is also kept queued, as R10 rules for a park that throws.
    expect(h.sr.takeParked('seg:').map((p) => p.key)).toEqual(['seg:throws', 'seg:parks']);
  });

  it('control: with no toast throwing, the same two items are parked and the fresh item replays (R10)', async () => {
    const { h, seen } = await loadWithThrowingPark(false);
    expect(h.fetchCalls.map((c) => c.options.body)).toEqual(['FRESH']);
    expect(h.queue()).toEqual([]);
    expect(seen).toEqual(['seg:throws', 'seg:parks']);
    expect(h.sr.takeParked('seg:').map((p) => p.key)).toEqual(['seg:throws', 'seg:parks']);
  });

  // LOSS-F4(a): the whole handover on ONE storage. A's page queues a save; then B signs in, so A's page stops and
  // leaves the item as it is. The next page decides by who loads it.
  const stopAsA = async (store, replaysBeforeStop = 0) => {
    let who = 'A';
    const a = makeHarness({
      storage: store,
      signedIn: () => who,
      keyPolicies: [{ prefix: 'seg:', parkRefused: true }],
    });
    a.setFetchScript([a.fail500(), a.fail500(), a.fail500()]);
    await a.sr.attempt('seg:k1', '/api/x', { method: 'POST', body: 'A-BODY' }).catch(() => {});
    for (let i = 0; i < replaysBeforeStop; i++) {
      await a.fireAllTimers(); // the owner answers; the replay gets a 500 and is rescheduled
      await settle();
    }
    who = 'B';
    await a.fireAllTimers(); // the answer names B: A's page stops
    await settle();
    expect(a.timers.size).toBe(0);
    return a;
  };

  it("flow: A's page stops when B signs in, and A's next page on the same storage replays the kept save (LOSS-F4)", async () => {
    const store = new Map();
    const a = await stopAsA(store);
    expect(a.fetchCalls).toHaveLength(1); // the live attempt only
    expect(a.queue().map((q) => [q.key, q.attempts])).toEqual([['seg:k1', 1]]);
    const next = makeHarness({ owner: 'A', signedIn: () => 'A', storage: store });
    await next.sr.processQueue();
    await next.fireAllTimers();
    await settle();
    expect(next.fetchCalls.map((c) => [c.url, c.options.body])).toEqual([['/api/x', 'A-BODY']]);
    expect(next.queue()).toEqual([]);
  });

  it("flow control: B's next page on that storage sends nothing, and the save stays in A's queue (LOSS-F4)", async () => {
    const store = new Map();
    await stopAsA(store);
    const b = makeHarness({ owner: 'B', signedIn: () => 'B', storage: store });
    await b.sr.processQueue();
    await b.fireAllTimers();
    await settle();
    expect(b.fetchCalls).toHaveLength(0);
    expect(JSON.parse(store.get(QUEUE_A)).map((q) => [q.key, q.attempts, q.options.body])).toEqual([
      ['seg:k1', 1, 'A-BODY'],
    ]);
  });

  it("flow: stopped with its last replay pending (attempts 3), A's next page parks the save and sends nothing (LOSS-F4)", async () => {
    const store = new Map();
    const a = await stopAsA(store, 2);
    expect(a.fetchCalls).toHaveLength(3); // the live attempt and two replays
    expect(a.queue().map((q) => [q.key, q.attempts])).toEqual([['seg:k1', 3]]);
    const seen = [];
    const next = makeHarness({
      owner: 'A',
      signedIn: () => 'A',
      storage: store,
      keyPolicies: parkSeg(seen),
    });
    await next.sr.processQueue();
    await next.fireAllTimers();
    await settle();
    expect(next.fetchCalls).toHaveLength(0);
    expect(next.queue()).toEqual([]);
    expect(next.toasts.map((t) => t.message)).toEqual([EXHAUSTED]);
    expect(seen.map((p) => [p.key, p.body])).toEqual([['seg:k1', 'A-BODY']]);
    expect(next.sr.takeParked('seg:k1', { exact: true }).map((p) => p.body)).toEqual(['A-BODY']);
  });
});

// R14 (INT-2 path a): a failed save is queued only for the person signed in NOW. In a stale tab (the page learned A,
// and B has signed in since), B's failed save was queued under A and A's next page replayed it as A's edit. So the
// queue asks signedInNow() first: someone else or nobody stops this instance's replays, queues nothing and rejects
// with the R7 message (the pane keeps the text, the editor's alert shows); an unknown answer queues, as a replay's
// unknown answer retries (R5). A first save, queued while A answers, has a live replay timer: the stop clears it.
describe('saveRetry queues a failed save only for the person signed in now (R14)', () => {
  const NOT_QUEUED = 'Vista mistókst. Vinsamlegast reyndu aftur.';

  const secondSaveWhile = async (answer) => {
    let who = 'A';
    const h = makeHarness({ signedIn: () => who });
    h.setFetchScript([h.fail500()]);
    await h.sr.attempt('seg:k0', '/api/x', { method: 'POST', body: 'T0' }).catch(() => {});
    const liveBefore = h.timers.size;
    const stored = [...h.store.entries()];
    who = answer;
    h.setFetchScript([h.fail500()]);
    const err = await h.sr
      .attempt('seg:k1', '/api/x', { method: 'POST', body: 'T1' })
      .catch((e) => e);
    return { h, err, liveBefore, stored };
  };

  for (const [who, answer] of [
    ['someone else is signed in', 'B'],
    ['nobody is signed in', null],
  ]) {
    it(`${who}: nothing is queued, it rejects with the R7 message, and the replays stop`, async () => {
      const { h, err, liveBefore, stored } = await secondSaveWhile(answer);
      expect(err.message).toBe(NOT_QUEUED);
      expect(h.sr.isRetryable(err)).toBe(false);
      expect([...h.store.entries()]).toEqual(stored); // nothing written: k0 stays as queued, for its owner
      expect([liveBefore, h.timers.size]).toEqual([1, 0]); // k0's live replay timer was cleared by the stop
      await h.fireAllTimers();
      await settle();
      expect(h.fetchCalls.map((c) => c.options.body)).toEqual(['T0', 'T1']); // the two live attempts only
    });
  }

  for (const [who, answer] of [
    ['it could not ask (undefined)', undefined],
    ['control: the owner is signed in', 'A'],
  ]) {
    it(`${who}: the save is queued as before and says it will retry`, async () => {
      const { h, err, liveBefore } = await secondSaveWhile(answer);
      expect(err.message).toMatch(/reyni aftur/);
      expect(h.queue().map((q) => [q.key, q.options.body])).toEqual([
        ['seg:k0', 'T0'],
        ['seg:k1', 'T1'],
      ]);
      expect([liveBefore, h.timers.size]).toEqual([1, 2]);
    });
  }
});

// SQ-F7 / MUT-F9: the browser wiring, run as a page runs it (a vm context whose global is the window). With the
// userStorage global it queues under that person's key; without it, loading does not throw and the owner fails
// closed: a failed save is refused, not retryable, and nothing is queued.
describe('saveRetry browser wiring (§C218, R1): uses window.userStorage, and fails closed without it', () => {
  const fs = require('fs');
  const srcOf = (mod) => fs.readFileSync(require.resolve(mod), 'utf-8');
  const NOT_QUEUED = 'Vista mistókst. Vinsamlegast reyndu aftur.';

  function loadPage({ withUserStorage }) {
    const store = new Map();
    const timers = [];
    // The DOM calls the notice frame makes (IR-18): it is made at load with role and aria-atomic, and a notice is
    // looked for among the frame's children before a box is added.
    const element = () => ({
      style: {},
      dataset: {},
      children: [],
      classList: { add() {}, remove() {}, contains: () => false },
      setAttribute() {},
      addEventListener() {},
      remove() {},
      appendChild() {},
    });
    const win = {
      document: {
        readyState: 'complete',
        getElementById: () => null,
        createElement: element,
        createTextNode: () => ({}),
        body: { appendChild() {} },
        addEventListener() {},
      },
      localStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
      },
      setTimeout: (fn, ms) => timers.push({ fn, ms }),
      clearTimeout: () => {},
    };
    win.window = win;
    const ctx = vm.createContext(win);
    // A network failure must be the page's own TypeError, or saveRetry's instanceof test cannot see it.
    const PageTypeError = vm.runInContext('TypeError', ctx);
    const page = { saveAnswer: 500 };
    win.fetch = (url) => {
      if (url === '/api/auth/me')
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ authenticated: true, user: { id: 7 } }),
        });
      if (page.saveAnswer === 'network')
        return Promise.reject(new PageTypeError('Failed to fetch'));
      return Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) });
    };
    if (withUserStorage) vm.runInContext(srcOf('../public/js/user-storage'), ctx);
    vm.runInContext(srcOf('../public/js/saveRetry'), ctx);
    return { win, store, timers, page };
  }
  const queueKeys = (store) => [...store.keys()].filter((k) => k.startsWith('saveRetry'));

  for (const answer of [500, 'network']) {
    it(`with window.userStorage, a failed save (${answer}) is queued under that person's key`, async () => {
      const { win, store, page } = loadPage({ withUserStorage: true });
      page.saveAnswer = answer;
      const err = await win.saveRetry
        .attempt('seg:k1', '/api/x', { method: 'POST', body: 'T' })
        .catch((e) => e);
      expect(err.message).not.toBe(NOT_QUEUED);
      if (answer === 'network') expect(win.saveRetry.isRetryable(err)).toBe(true);
      expect(queueKeys(store)).toEqual(['saveRetryQueue:u=7:']);
    });

    it(`without window.userStorage, loading does not throw and a failed save (${answer}) is refused, nothing queued`, async () => {
      const { win, store, timers, page } = loadPage({ withUserStorage: false });
      expect(typeof win.saveRetry.attempt).toBe('function');
      expect(timers).toHaveLength(1); // the load-time processQueue
      await expect(timers[0].fn()).resolves.toBeUndefined();
      page.saveAnswer = answer;
      const err = await win.saveRetry
        .attempt('seg:k1', '/api/x', { method: 'POST', body: 'T' })
        .catch((e) => e);
      expect(err.message).toBe(NOT_QUEUED);
      expect(win.saveRetry.isRetryable(err)).toBe(false);
      expect(queueKeys(store)).toEqual([]);
      expect(timers).toHaveLength(1); // no retry was scheduled
    });
  }
});
