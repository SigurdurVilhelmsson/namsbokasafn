/**
 * userStorage (§C218): the signed-in person's id, for building per-person
 * localStorage keys so unsaved text on a shared computer is kept for its
 * author alone.
 *
 * Identity comes from GET /api/auth/me fetched with cache: 'no-store', never
 * from a cached copy. UMD shape like saveRetry.js: the browser global
 * `userStorage` is the instance built with the real fetch/setTimeout and also
 * carries `scopedNamespace`; CommonJS exports { scopedNamespace, createUserStorage }.
 */
(function (root) {
  'use strict';

  const MAX_TRIES = 3;
  const RETRY_WAIT_MS = 1000;

  /**
   * Build a per-person key namespace. The namespace stays first so prefix
   * sweeps over it keep matching.
   * @param {string} namespace e.g. 'seg-draft:'
   * @param {string} userId the signed-in person's id (non-empty string)
   * @returns {string} e.g. 'seg-draft:u=99997:'
   * @throws {TypeError} unless userId is a non-empty string
   */
  function scopedNamespace(namespace, userId) {
    if (typeof userId !== 'string' || userId === '') {
      throw new TypeError('scopedNamespace: userId must be a non-empty string');
    }
    return namespace + 'u=' + encodeURIComponent(userId) + ':';
  }

  /**
   * @param {{ fetch: Function, setTimeout: Function }} deps
   * @returns {{
   *   ready: () => Promise<string|null>,
   *   userId: () => string|null,
   *   scope: (namespace: string) => string,
   *   signedInNow: () => Promise<string|null|undefined>
   * }} ready() memoizes only a definitive answer (HTTP-ok JSON); after
   *   MAX_TRIES failures it resolves null and the next call asks again.
   *   signedInNow() is one fresh, unmemoized lookup (undefined when it fails).
   */
  function createUserStorage(deps) {
    const fetchFn = deps.fetch;
    const setTimeoutFn = deps.setTimeout;

    let memoized = false;
    let id = null;
    let inFlight = null;

    // One request. Resolves the id or null for a definitive answer; rejects
    // for a non-ok status, a network error or a body that is not JSON, and
    // for an answer that says someone is signed in but carries no usable id
    // (W5): a non-empty string or a finite number. As a string, a missing id
    // would be the scope 'undefined' (or 'null', or ''), shared by everyone.
    async function lookup() {
      const res = await fetchFn('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' });
      if (!res || !res.ok) throw new Error('auth/me not ok');
      const body = await res.json();
      if (!body || !body.authenticated) return null;
      const userIdOf = body.user ? body.user.id : undefined;
      const usable =
        (typeof userIdOf === 'string' && userIdOf !== '') ||
        (typeof userIdOf === 'number' && Number.isFinite(userIdOf));
      if (!usable) throw new Error('auth/me named no user id');
      return String(userIdOf);
    }

    function wait() {
      return new Promise(function (resolve) {
        setTimeoutFn(resolve, RETRY_WAIT_MS);
      });
    }

    async function lookupWithRetries() {
      for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
        try {
          const found = await lookup();
          id = found;
          memoized = true;
          return found;
        } catch {
          if (attempt < MAX_TRIES) await wait();
        }
      }
      return null;
    }

    function ready() {
      if (memoized) return Promise.resolve(id);
      if (!inFlight) {
        inFlight = lookupWithRetries().then(
          function (v) {
            inFlight = null;
            return v;
          },
          function (e) {
            inFlight = null;
            throw e;
          }
        );
      }
      return inFlight;
    }

    function userId() {
      return memoized ? id : null;
    }

    function scope(namespace) {
      return scopedNamespace(namespace, userId());
    }

    async function signedInNow() {
      try {
        return await lookup();
      } catch {
        return undefined;
      }
    }

    return { ready: ready, userId: userId, scope: scope, signedInNow: signedInNow };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { scopedNamespace: scopedNamespace, createUserStorage: createUserStorage };
  }

  if (typeof window !== 'undefined') {
    const instance = createUserStorage({
      fetch: function () {
        return root.fetch.apply(root, arguments);
      },
      setTimeout: function (fn, ms) {
        return root.setTimeout(fn, ms);
      },
    });
    instance.scopedNamespace = scopedNamespace;
    root.userStorage = instance;
  }
})(typeof window !== 'undefined' ? window : globalThis);
