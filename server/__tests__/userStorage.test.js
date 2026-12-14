// server/__tests__/userStorage.test.js
/**
 * userStorage (§C218): the signed-in person's id, used to build per-person storage keys.
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import vm from 'vm';

const require = createRequire(import.meta.url);
const { scopedNamespace, createUserStorage } = require('../public/js/user-storage');
const serverDir = join(dirname(fileURLToPath(import.meta.url)), '..');

const immediate = (fn) => {
  fn();
  return 0;
};

/** A fake fetch answering from a mutable `answer`: a JSON body, 'reject', or { ok: false } / { notJson: true }. */
function makeFetch(initial) {
  const state = { answer: initial, calls: [] };
  const fetchFn = (url, opts) => {
    state.calls.push({ url, opts });
    const a = state.answer;
    if (a === 'reject') return Promise.reject(new Error('network'));
    if (a && a.ok === false)
      return Promise.resolve({ ok: false, status: 500, json: async () => ({}) });
    if (a && a.notJson)
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError('not json');
        },
      });
    return Promise.resolve({ ok: true, status: 200, json: async () => a });
  };
  return { state, fetchFn };
}

function make(initial) {
  const f = makeFetch(initial);
  const us = createUserStorage({ fetch: f.fetchFn, setTimeout: immediate });
  return { ...f, us };
}

describe('scopedNamespace', () => {
  it('puts the namespace first and encodes the id', () => {
    expect(scopedNamespace('seg-draft:', 'a b')).toBe('seg-draft:u=a%20b:');
  });
  it('throws TypeError for an empty id', () => {
    expect(() => scopedNamespace('x:', '')).toThrow(TypeError);
  });
  it('throws TypeError for a null id', () => {
    expect(() => scopedNamespace('x:', null)).toThrow(TypeError);
  });
  it('throws TypeError for a non-string id', () => {
    expect(() => scopedNamespace('x:', 5)).toThrow(TypeError);
  });
});

describe('ready()', () => {
  it('resolves the id as a string', async () => {
    const { us } = make({ authenticated: true, user: { id: 99997 } });
    expect(await us.ready()).toBe('99997');
  });
  it('requests /api/auth/me with no-store and same-origin credentials', async () => {
    const { us, state } = make({ authenticated: true, user: { id: 1 } });
    await us.ready();
    expect(state.calls[0]).toEqual({
      url: '/api/auth/me',
      opts: { credentials: 'same-origin', cache: 'no-store' },
    });
  });
  it('memoizes: a second ready() makes no second request', async () => {
    const { us, state } = make({ authenticated: true, user: { id: 99997 } });
    await us.ready();
    await us.ready();
    expect(state.calls.length).toBe(1);
  });
  it('userId() returns the memoized id', async () => {
    const { us } = make({ authenticated: true, user: { id: 7 } });
    await us.ready();
    expect(us.userId()).toBe('7');
  });
  it('userId() is null before ready()', () => {
    const { us } = make({ authenticated: true, user: { id: 7 } });
    expect(us.userId()).toBe(null);
  });
  it('resolves null for a signed-out answer, memoized', async () => {
    const { us, state } = make({ authenticated: false });
    expect(await us.ready()).toBe(null);
    await us.ready();
    expect(state.calls.length).toBe(1);
  });
  it('shares an in-flight lookup between concurrent callers', async () => {
    const { us, state } = make({ authenticated: true, user: { id: 5 } });
    const [a, b] = await Promise.all([us.ready(), us.ready()]);
    expect([a, b, state.calls.length]).toEqual(['5', '5', 1]);
  });
  it('after 3 failed tries resolves null, and a later ready() asks again (Review Focus 3)', async () => {
    const { us, state } = make('reject');
    expect(await us.ready()).toBe(null);
    expect(state.calls.length).toBe(3);
    state.answer = { authenticated: true, user: { id: 99997 } };
    expect(await us.ready()).toBe('99997');
    expect(state.calls.length).toBe(4);
  });
  it('treats a non-ok HTTP status as a failed try, not as signed out', async () => {
    const { us, state } = make({ ok: false });
    expect(await us.ready()).toBe(null);
    expect(state.calls.length).toBe(3);
    expect(us.userId()).toBe(null);
  });
  it('treats a non-JSON body as a failed try', async () => {
    const { us, state } = make({ notJson: true });
    await us.ready();
    expect(state.calls.length).toBe(3);
  });
  it('recovers when a later try within one ready() succeeds', async () => {
    const { us, state, fetchFn } = make('reject');
    let n = 0;
    const flaky = (u, o) => {
      n++;
      if (n === 2) state.answer = { authenticated: true, user: { id: 3 } };
      return fetchFn(u, o);
    };
    const us2 = createUserStorage({ fetch: flaky, setTimeout: immediate });
    expect(await us2.ready()).toBe('3');
    expect(us).toBeTruthy();
  });
  it('waits between tries through the injected setTimeout (1 s)', async () => {
    const delays = [];
    const f = makeFetch('reject');
    const us = createUserStorage({
      fetch: f.fetchFn,
      setTimeout: (fn, ms) => {
        delays.push(ms);
        fn();
        return 0;
      },
    });
    await us.ready();
    expect(delays).toEqual([1000, 1000]);
  });
});

describe('scope()', () => {
  it('throws before an id is known', () => {
    const { us } = make({ authenticated: true, user: { id: 99997 } });
    expect(() => us.scope('fig-draft:')).toThrow(TypeError);
  });
  it('builds the key once ready', async () => {
    const { us } = make({ authenticated: true, user: { id: 99997 } });
    await us.ready();
    expect(us.scope('fig-draft:')).toBe('fig-draft:u=99997:');
  });
  it('throws when signed out', async () => {
    const { us } = make({ authenticated: false });
    await us.ready();
    expect(() => us.scope('fig-draft:')).toThrow(TypeError);
  });
});

describe('signedInNow()', () => {
  it('requests on every call and is never memoized', async () => {
    const { us, state } = make({ authenticated: true, user: { id: 'A' } });
    expect(await us.signedInNow()).toBe('A');
    state.answer = { authenticated: true, user: { id: 'B' } };
    expect(await us.signedInNow()).toBe('B');
    expect(state.calls.length).toBe(2);
  });
  it('does not set userId()', async () => {
    const { us } = make({ authenticated: true, user: { id: 'A' } });
    await us.signedInNow();
    expect(us.userId()).toBe(null);
  });
  it('resolves null when signed out', async () => {
    const { us } = make({ authenticated: false });
    expect(await us.signedInNow()).toBe(null);
  });
  it('resolves undefined when fetch rejects', async () => {
    const { us } = make('reject');
    expect(await us.signedInNow()).toBeUndefined();
  });
  it('resolves undefined on a non-ok status', async () => {
    const { us } = make({ ok: false });
    expect(await us.signedInNow()).toBeUndefined();
  });
});

// W5 (M1-a): an answer that says someone is signed in but names no usable id is a failed answer, never a person. As a
// string it would be the scope 'undefined', 'null' or '', which everyone it reached would share. So signedInNow()
// gives undefined (could not ask), and ready() counts it as a failed try: three tries, null, nothing memoized.
describe('an authenticated answer with no usable user id fails closed (W5)', () => {
  for (const [shape, user] of [
    ['user: {}', {}],
    ['id: null', { id: null }],
    ["id: ''", { id: '' }],
  ]) {
    it(`${shape}: signedInNow() resolves undefined`, async () => {
      const { us } = make({ authenticated: true, user });
      expect(await us.signedInNow()).toBeUndefined();
    });
    it(`${shape}: ready() counts it as a failed try: three tries, null, and no id memoized`, async () => {
      const { us, state } = make({ authenticated: true, user });
      const found = await us.ready();
      expect([found, state.calls.length, us.userId()]).toEqual([null, 3, null]);
    });
  }
  it("control: id: 7 is the person '7', for both", async () => {
    const { us, state } = make({ authenticated: true, user: { id: 7 } });
    expect([await us.signedInNow(), await us.ready(), state.calls.length]).toEqual(['7', '7', 2]);
  });
});

describe('browser wiring (R1)', () => {
  const src = readFileSync(join(serverDir, 'public', 'js', 'user-storage.js'), 'utf-8');
  const win = { fetch: () => Promise.reject(new Error('x')), setTimeout: immediate };
  vm.runInNewContext(src, { window: win });

  it('window.userStorage carries the same scopedNamespace behaviour as the export', () => {
    expect(win.userStorage.scopedNamespace('seg-draft:', 'a b')).toBe(
      scopedNamespace('seg-draft:', 'a b')
    );
  });
  it('window.userStorage is an instance with ready/scope', () => {
    expect([typeof win.userStorage.ready, typeof win.userStorage.scope]).toEqual([
      'function',
      'function',
    ]);
  });
});

describe('load order in the views', () => {
  const tag = '<script src="/js/user-storage.js"></script>';
  const segHtml = readFileSync(join(serverDir, 'views', 'segment-editor.html'), 'utf-8');
  const locHtml = readFileSync(join(serverDir, 'views', 'localization-editor.html'), 'utf-8');

  for (const [name, html, followers] of [
    ['segment-editor', segHtml, ['saveRetry.js', 'tabGuard.js', 'figure-drafts.js']],
    ['localization-editor', locHtml, ['saveRetry.js', 'tabGuard.js']],
  ]) {
    for (const f of followers) {
      it(`${name}: user-storage.js comes before ${f}`, () => {
        const i = html.indexOf(tag);
        expect(i).toBeGreaterThan(-1);
        const j = html.indexOf(`<script src="/js/${f}"></script>`);
        expect(j).toBeGreaterThan(-1);
        expect(i).toBeLessThan(j);
      });
    }
  }
});

describe("the localization editor's draft keys are the signed-in person's (§C218)", () => {
  const locSrc = readFileSync(join(serverDir, 'public', 'js', 'localization-editor.js'), 'utf-8');
  const SCOPED = "userStorage.scope('loc-draft:')";

  /** Every string literal that starts with the draft namespace and is not the argument of a userStorage.scope( call. */
  function bareDraftLiterals(text) {
    const bare = [];
    const literal = /(['"`])loc-draft:/g;
    let m;
    while ((m = literal.exec(text))) {
      if (!text.slice(0, m.index).endsWith('userStorage.scope(')) {
        bare.push(text.slice(m.index, m.index + 24));
      }
    }
    return bare;
  }

  it('the check finds the one bare literal in a fixture that also holds a scoped one (control)', () => {
    const fixture = `var k = ${SCOPED} + a; var old = 'loc-draft:' + b;`;
    expect(bareDraftLiterals(fixture)).toEqual(["'loc-draft:' + b;"]);
  });
  it('localization-editor.js builds the namespace through userStorage.scope', () => {
    expect(locSrc.includes(SCOPED)).toBe(true);
  });
  it('localization-editor.js holds no draft-namespace literal outside a userStorage.scope( call', () => {
    expect(bareDraftLiterals(locSrc)).toEqual([]);
  });
});
