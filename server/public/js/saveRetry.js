/**
 * Save Retry Queue
 *
 * Catches retryable save failures, queues them in localStorage,
 * and retries with exponential backoff. Shows toast notifications.
 *
 * UMD factory (item 13): browser global `saveRetry` instantiated with real
 * deps; CommonJS exports `createSaveRetry` so Vitest can drive the queue
 * behaviorally with fake fetch/storage/timers — the queue's first behavioral
 * tests (static pins prove presence, not behavior).
 */
(function (root) {
  'use strict';

  // §C218: the per-person key builder. CommonJS takes it from user-storage.js; the browser reads it off the
  // userStorage global (ruling R1), which loads first. Missing there: no builder, and the owner below fails closed.
  const scopedNamespace =
    typeof module !== 'undefined' && module.exports
      ? require('./user-storage').scopedNamespace
      : root.userStorage && root.userStorage.scopedNamespace;

  // G1.1 (spec §5.18 row 5; plan decision 27): the queue is shared, so a segment save or an MT accept is marked
  // replayed on WHICHEVER page replays it, the Pass 2 editor's included. Pass 2's own keys get no policy.
  const DEFAULT_KEY_POLICIES = Object.freeze([
    Object.freeze({ prefix: 'seg:', markReplayed: true }),
    Object.freeze({ prefix: 'acc:', markReplayed: true }),
  ]);

  /**
   * @param {object} deps
   * @param {{
   *   ready: () => Promise<string|null>,
   *   userId: () => string|null,
   *   signedInNow: () => Promise<string|null|undefined>
   * }} deps.owner who is signed in (the userStorage helper fits). Read at USE time, never latched: every storage
   *   key is built from owner.userId() at that moment, and with no id a load returns [] and a save writes nothing.
   *   A replay first asks signedInNow(). The owner's id: the replay is sent. Someone else's id, or null (signed
   *   out): this instance's replays stop for good and storage is left untouched. An unknown answer (undefined, or
   *   the lookup rejected) sends nothing and counts as one failed attempt of that replay, as a network failure
   *   does (controller ruling R5).
   */
  function createSaveRetry(deps) {
    const owner = deps.owner;
    const fetchFn = deps.fetch;
    const storage = deps.storage;
    const setTimeoutFn = deps.setTimeout;
    const clearTimeoutFn = deps.clearTimeout;
    const now = deps.now;
    const toast = deps.toast;

    const STORAGE_NS = 'saveRetryQueue:';
    const MAX_ATTEMPTS = 3;
    const BACKOFF_BASE = 1000; // 1s, 2s, 4s
    const EXPIRY_MS = 60 * 60 * 1000; // 1 hour

    const activeTimers = {};

    const PARKED_NS = 'saveRetryParked:';
    // Set when signedInNow() definitively names someone other than the page's owner (another id, or null for
    // signed out): this instance replays nothing afterwards. An unknown answer never sets it (R5).
    let stopped = false;
    // R7: the rejection of a failed save that was NOT queued. Not retryable, so the editor's alert shows. Wording
    // approved by [USER] on 2026-12-11.
    const NOT_QUEUED_MESSAGE = 'Vista mistókst. Vinsamlegast reyndu aftur.';

    // The attempt count as every 'eftir N tilraunir' toast says it: '1 tilraun' for one attempt, else 'N tilraunir'
    // ([USER] 2026-12-11, twice). N is at most MAX_ATTEMPTS (3) for every item this module writes, so 21 (which
    // Icelandic would also put in the singular) cannot arise from them; only a stored item whose count something else
    // wrote could carry it into the load-time park, which passes the stored count on unchecked. The ruling is N === 1.
    function attemptsPhrase(n) {
      return n === 1 ? '1 tilraun' : n + ' tilraunir';
    }

    // The load-time retry toast's count, as it says it: '1 óvistaða breytingu' for one item, else 'N óvistaðar
    // breytingar' ([USER] 2026-12-12, D11). The ruling is N === 1, as attemptsPhrase's; Icelandic also puts 21, 31, ...
    // (not 11) in the singular, and the ruling does not cover those, so they are not handled.
    function unsavedPhrase(n) {
      return n === 1 ? '1 óvistaða breytingu' : n + ' óvistaðar breytingar';
    }

    // The storage key for this person, from the owner at this moment; null when nobody is known.
    function keyFor(namespace) {
      const id = owner.userId();
      return typeof id === 'string' && id !== '' ? scopedNamespace(namespace, id) : null;
    }

    function stopReplays() {
      stopped = true;
      Object.keys(activeTimers).forEach(function (k) {
        clearTimeoutFn(activeTimers[k]);
        delete activeTimers[k];
      });
    }
    const PARKED_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // the drafts' window (tabGuard.js)
    const keyPolicies = [];

    // ----------------------------------------------------------------
    // KEY POLICIES (G1.1, spec §5.18). Opt-in per key prefix, so a page
    // that registers none (the Pass 2 editor) behaves exactly as before.
    // onReplayed (PR1 review C5): a replay that succeeds runs outside the
    // caller's promise, so the caller's success path never sees its answer;
    // the hook hands it to the key's owner. A key with no hook never reads
    // the body of a successful replay, as before.
    // ----------------------------------------------------------------

    function setKeyPolicy(prefix, policy) {
      for (let i = keyPolicies.length - 1; i >= 0; i--) {
        if (keyPolicies[i].prefix === prefix) keyPolicies.splice(i, 1);
      }
      keyPolicies.push({
        prefix: prefix,
        markReplayed: !!(policy && policy.markReplayed),
        parkRefused: !!(policy && policy.parkRefused),
        onParked: policy && typeof policy.onParked === 'function' ? policy.onParked : null,
        onReplayed: policy && typeof policy.onReplayed === 'function' ? policy.onReplayed : null,
      });
    }

    function policyFor(key) {
      let best = null;
      for (let i = 0; i < keyPolicies.length; i++) {
        const p = keyPolicies[i];
        if (key.indexOf(p.prefix) === 0 && (!best || p.prefix.length > best.prefix.length))
          best = p;
      }
      return best || { markReplayed: false, parkRefused: false, onParked: null, onReplayed: null };
    }

    /** What a replay sends: the stored options, with replayed: true when the key's owner asked. */
    function replayOptions(stored) {
      const opts = stored.options;
      if (!policyFor(stored.key).markReplayed || typeof opts.body !== 'string') return opts;
      let parsed;
      try {
        parsed = JSON.parse(opts.body);
      } catch {
        return opts; // not JSON: replay it as stored
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return opts;
      parsed.replayed = true;
      return {
        method: opts.method,
        headers: opts.headers,
        body: JSON.stringify(parsed),
        credentials: opts.credentials,
      };
    }

    // ----------------------------------------------------------------
    // PARKED REPLAYS (index decision 12). A replay runs outside the caller's
    // promise and can outlive the page, so a refusal answered to one, or a 5xx
    // or a network failure that leaves it no attempt, is kept here for its
    // owner instead of being dropped with a toast.
    // ----------------------------------------------------------------

    // A stored list as this module writes it: an array of objects with a string key. Anything else in storage
    // reads as [], and an element of any other shape is skipped, so the valid items beside it are kept (a later
    // save of the list then drops only the corrupt element). loadQueue asks for an options object too (R10).
    function storedList(raw) {
      const list = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(list)) return [];
      return list.filter(function (x) {
        return x !== null && typeof x === 'object' && typeof x.key === 'string';
      });
    }

    function loadParked() {
      try {
        const k = keyFor(PARKED_NS);
        if (k === null) return [];
        return storedList(storage.getItem(k));
      } catch {
        // parse error: nothing usable is parked
        return [];
      }
    }

    // true when the list reached storage (written, or removed when empty); false when it did not (no key, or the
    // write failed, typically a full storage).
    function saveParked(list) {
      try {
        const k = keyFor(PARKED_NS);
        if (k === null) return false;
        if (list.length === 0) storage.removeItem(k);
        else storage.setItem(k, JSON.stringify(list));
        return true;
      } catch {
        toast('Geymsla í vafra er full — endurtilraunir gætu glatast.', 'error');
        return false;
      }
    }

    // exhaustedAttempts: the attempt count when a 5xx or a network failure left no attempt (decision 28), else null.
    // status: the HTTP status answered, or null when no answer reached the page (network failures).
    // Returns whether the parked copy reached storage. Only then does the page say the text was kept and hand it
    // to the owner's hook (R9): a caller that still holds the item keeps it when this is false.
    function park(stored, status, data, exhaustedAttempts) {
      const item = {
        key: stored.key,
        url: stored.url,
        body: stored.options.body,
        status: status,
        code: data && typeof data.error === 'string' ? data.error : null,
        message: data && typeof data.message === 'string' ? data.message : null,
        parkedAt: now(),
      };
      const list = loadParked().filter(function (p) {
        return p.key !== item.key;
      });
      list.push(item);
      if (!saveParked(list)) return false;
      toast(
        exhaustedAttempts
          ? // Wording added 2026-11-04 and approved as written by [USER] the same day (index § Answers, "Later
            // answers"); one attempt is '1 tilraun' ([USER] 2026-12-11). It shows for a replay that 5xx answers
            // exhausted, one that network failures exhausted, and an item the owner's page will not replay (R6).
            'Vista mistókst eftir ' +
              attemptsPhrase(exhaustedAttempts) +
              ' — textinn var geymdur og birtist aftur í bútnum.'
          : // Wording approved by [USER] 2026-11-04 (index decision 13).
            'Vistun var hafnað — textinn var geymdur og birtist aftur í bútnum.',
        'error',
        true
      );
      const policy = policyFor(stored.key);
      if (policy.onParked) {
        try {
          policy.onParked(item);
        } catch {
          // the owner's hook failing must not lose the text: it stays parked
        }
      }
      return true;
    }

    function takeParked(prefix, options) {
      const exact = !!(options && options.exact);
      const matches = function (p) {
        return (
          typeof p.key === 'string' && (exact ? p.key === prefix : p.key.indexOf(prefix) === 0)
        );
      };
      const list = loadParked();
      const taken = list.filter(matches);
      if (taken.length > 0) {
        saveParked(
          list.filter(function (p) {
            return !matches(p);
          })
        );
      }
      return taken;
    }

    // After keyPolicies exists: the policies the caller passes (the browser wiring passes DEFAULT_KEY_POLICIES).
    (deps.keyPolicies || []).forEach(function (p) {
      setKeyPolicy(p.prefix, p);
    });

    // ----------------------------------------------------------------
    // QUEUE MANAGEMENT (localStorage)
    // ----------------------------------------------------------------

    function loadQueue() {
      try {
        const k = keyFor(STORAGE_NS);
        if (k === null) return [];
        // R10: a queue item also needs its options, an object (the park and the replay both read them). An element
        // without them is skipped like any other bad element, so it costs nothing beside it.
        return storedList(storage.getItem(k)).filter(function (x) {
          return x.options !== null && typeof x.options === 'object';
        });
      } catch {
        // parse error
        return [];
      }
    }

    function saveQueue(queue) {
      try {
        const k = keyFor(STORAGE_NS);
        if (k === null) return;
        storage.setItem(k, JSON.stringify(queue));
      } catch {
        toast('Geymsla í vafra er full — endurtilraunir gætu glatast.', 'error');
      }
    }

    function addToQueue(item) {
      let queue = loadQueue();
      // Deduplicate by key
      queue = queue.filter(function (q) {
        return q.key !== item.key;
      });
      queue.push(item);
      saveQueue(queue);
    }

    function removeFromQueue(key) {
      let queue = loadQueue();
      queue = queue.filter(function (q) {
        return q.key !== key;
      });
      saveQueue(queue);
    }

    function cancelPending(key) {
      if (activeTimers[key] !== undefined) {
        clearTimeoutFn(activeTimers[key]);
        delete activeTimers[key];
      }
      removeFromQueue(key);
    }

    // ----------------------------------------------------------------
    // RETRYABLE CHECK
    // ----------------------------------------------------------------

    function isRetryableError(err) {
      // TypeError = network failure (fetch failed)
      if (err instanceof TypeError) return true;
      // HTTP 5xx
      if (err.status && err.status >= 500 && err.status < 600) return true;
      return false;
    }

    function isRetryableResponse(response) {
      return response.status >= 500 && response.status < 600;
    }

    // ----------------------------------------------------------------
    // RETRY LOGIC
    // ----------------------------------------------------------------

    function queueForRetry(item) {
      // Exactly one live timer per key: cancel a predecessor before queueing.
      if (activeTimers[item.key] !== undefined) {
        clearTimeoutFn(activeTimers[item.key]);
        delete activeTimers[item.key];
      }
      addToQueue(item);
      executeRetry(item);
    }

    // Item 13: the live queue entry for `key`, but only if it is still `qid`'s.
    // A missing or qid-mismatched entry means a success purged it or a newer
    // save replaced it under the same key. Acting on the stale attempt —
    // replaying its body, evicting the newer entry, cancelling the newer timer,
    // or firing a success toast — is exactly the stale-overwrite this module
    // exists to prevent. Shared by the fire-time guard AND both post-fetch
    // continuations: the qid identity can change during the async fetch, so it
    // must be re-checked when the fetch settles, not only when the timer fires.
    // (Pre-qid legacy entries: undefined === undefined, so a legacy entry still
    // resolves to itself — graceful.)
    function currentEntry(key, qid) {
      const live = loadQueue().find(function (q) {
        return q.key === key;
      });
      return live && live.qid === qid ? live : null;
    }

    function executeRetry(queueItem) {
      if (stopped) return;
      const delay = BACKOFF_BASE * Math.pow(2, queueItem.attempts - 1);

      activeTimers[queueItem.key] = setTimeoutFn(function () {
        delete activeTimers[queueItem.key];
        if (stopped) return;

        // Only the CURRENT entry for this key may fire (silent abort otherwise:
        // a superseded retry is a correct non-event).
        if (!currentEntry(queueItem.key, queueItem.qid)) return;

        // §C218: ask who is signed in NOW. Only the page's owner gets the replay sent. A definitive answer that is
        // not the owner (another id, or null: signed out) ends this instance's replays, and storage stays as it is
        // for its owner. An unknown answer (R5: the lookup failed, typically in the very outage that queued the
        // save) is not a change of person: it sends nothing and counts as one failed attempt of this replay.
        return Promise.resolve()
          .then(function () {
            return owner.signedInNow();
          })
          .catch(function () {
            return undefined;
          })
          .then(function (who) {
            if (stopped) return;
            const mine = owner.userId();
            if (who === null || (typeof who === 'string' && who !== mine)) {
              stopReplays();
              return;
            }
            // The await above is a new gap: the entry may have been superseded or purged during it.
            const stored = currentEntry(queueItem.key, queueItem.qid);
            if (!stored) return;
            if (who !== mine) {
              retryOrKeep(stored); // unknown: nothing is sent
              return;
            }
            fireReplay(stored);
          });
      }, delay);
    }

    // A replay that could not be sent (a network failure, or an unknown sign-in answer, R5): try again with the
    // backoff while attempts remain. Out of attempts, a key whose policy keeps text parks it (decision 28); any
    // other key is dropped with today's toast. `stored` must be the live entry (currentEntry).
    function retryOrKeep(stored) {
      if (stored.attempts < MAX_ATTEMPTS) {
        stored.attempts++;
        stored.nextRetry = now() + BACKOFF_BASE * Math.pow(2, stored.attempts - 1);
        queueForRetry(stored);
      } else if (policyFor(stored.key).parkRefused) {
        // [USER] 2026-11-04 (decision 28): network failures that exhaust MAX_ATTEMPTS keep the text too, as an
        // exhausted 5xx does. No answer reached the page, so the parked item has status null: that is how it says
        // "network". A key with no policy falls through to today's toast-and-drop below.
        // R9: parked first, and removed from the queue only once the parked copy reached storage, so a park that
        // could not be written leaves the item queued for the owner's next page.
        if (park(stored, null, null, stored.attempts)) removeFromQueue(stored.key);
      } else {
        removeFromQueue(stored.key);
        toast(
          'Vista mistókst eftir ' +
            attemptsPhrase(stored.attempts) +
            '. Vinsamlegast reyndu aftur.',
          'error',
          true
        );
      }
    }

    function fireReplay(stored) {
      fetchFn(stored.url, replayOptions(stored))
        .then(function (response) {
          // Re-check: a newer save may have replaced (or a cross-tab success
          // purged) this key's entry while the fetch was in flight. If so,
          // this stale completion must not touch the queue or toast.
          if (!currentEntry(stored.key, stored.qid)) return;
          if (response.ok) {
            removeFromQueue(stored.key);
            toast('Vista t\u00F3kst eftir endurtilraun', 'success');
            const onReplayed = policyFor(stored.key).onReplayed;
            if (onReplayed) {
              // The item as queued (the body without the replay's mark), and the parsed answer, or null when the
              // answer is not JSON. The save succeeded: the owner's hook failing changes nothing here.
              const item = { key: stored.key, url: stored.url, body: stored.options.body };
              const hand = function (data) {
                try {
                  onReplayed(item, data);
                } catch {
                  // the replay landed and its toast showed; nothing to undo
                }
              };
              return response.json().then(hand, function () {
                hand(null);
              });
            }
          } else if (isRetryableResponse(response) && stored.attempts < MAX_ATTEMPTS) {
            stored.attempts++;
            stored.nextRetry = now() + BACKOFF_BASE * Math.pow(2, stored.attempts - 1);
            queueForRetry(stored);
          } else if (policyFor(stored.key).parkRefused) {
            // Spec §5.6: ANY non-5xx answer to a replay keeps the text (decision 28), not only a 409; and so
            // does a 5xx that exhausts MAX_ATTEMPTS ([USER] 2026-11-04). A key with no policy falls through to
            // today's toast-and-drop below.
            const exhaustedAttempts = isRetryableResponse(response) ? stored.attempts : null;
            removeFromQueue(stored.key);
            return response.json().then(
              function (data) {
                park(stored, response.status, data, exhaustedAttempts);
              },
              function () {
                park(stored, response.status, null, exhaustedAttempts);
              }
            );
          } else {
            removeFromQueue(stored.key);
            toast(
              'Vista mist\u00F3kst eftir ' +
                attemptsPhrase(stored.attempts) +
                '. Vinsamlegast reyndu aftur.',
              'error',
              true
            );
          }
        })
        .catch(function (err) {
          // Same stale-completion re-check as the success branch above.
          if (!currentEntry(stored.key, stored.qid)) return;
          if (isRetryableError(err)) {
            retryOrKeep(stored); // a network failure: retried, then parked or dropped
          } else {
            removeFromQueue(stored.key);
            toast(
              'Vista mist\u00F3kst eftir ' +
                attemptsPhrase(stored.attempts) +
                '. Vinsamlegast reyndu aftur.',
              'error',
              true
            );
          }
        });
    }

    // ----------------------------------------------------------------
    // PUBLIC API
    // ----------------------------------------------------------------

    /**
     * Queue a failed first attempt for replay, for the person who made it. Rejects, queueing nothing, when nobody
     * is signed in or this instance has been stopped (§C218), and when the person signed in now is not the page's
     * owner (R14).
     */
    function queueFailedSave(key, url, options) {
      return owner.ready().then(function (id) {
        if (stopped || typeof id !== 'string' || id === '') {
          return Promise.reject(new Error('no owner'));
        }
        // R14 (INT-2 path a): ask who is signed in NOW, as a replay does. In a stale tab the page's owner is A while B
        // has signed in since, and a save B makes there would be queued under A and replayed by A's next page as A's
        // edit. Someone else, or nobody: this instance stops, as a replay that hears the same stops it, and nothing
        // is queued, so the save rejects with the R7 message and the pane keeps its text. An unknown answer (the
        // lookup failed, often in the very outage that failed the save) queues, as before.
        return Promise.resolve()
          .then(function () {
            return owner.signedInNow();
          })
          .catch(function () {
            return undefined;
          })
          .then(function (who) {
            if (stopped) return Promise.reject(new Error('stopped'));
            if (who === null || (typeof who === 'string' && who !== owner.userId())) {
              stopReplays();
              return Promise.reject(new Error('not the owner'));
            }
            enqueueFailedSave(key, url, options);
          });
      });
    }

    // The failed save as a queue item, its replay scheduled; queueFailedSave decides whether it may be queued.
    function enqueueFailedSave(key, url, options) {
      queueForRetry({
        key: key,
        url: url,
        options: {
          method: options.method,
          headers: options.headers,
          body: options.body,
          credentials: options.credentials,
        },
        attempts: 1,
        nextRetry: now() + BACKOFF_BASE,
        createdAt: now(),
        qid: now() + ':' + Math.random().toString(36).slice(2),
      });
      toast('Vista mist\u00F3kst \u2014 reyni aftur...', 'error');
    }

    /**
     * Attempt a save with retry on failure.
     * @param {string} key - Unique key for deduplication
     * @param {string} url - The fetch URL
     * @param {object} options - The fetch options (method, headers, body, credentials)
     * @returns {Promise<object>} - Resolves with parsed JSON on success
     */
    function attempt(key, url, options) {
      return fetchFn(url, options)
        .then(function (response) {
          if (response.ok) {
            cancelPending(key);
            return response.json();
          }

          if (isRetryableResponse(response)) {
            return queueFailedSave(key, url, options).then(
              function () {
                // §C307 A2: with its status it reads as retryable (isRetryable), as a queued network failure does: the
                // queue's own notice has said the save is tried again, and the page adds no error of its own.
                const err = new Error('Server villa (' + response.status + ') \u2014 reyni aftur');
                err.status = response.status;
                return Promise.reject(err);
              },
              function () {
                // R7: nothing was queued, so it must not say it will retry, nor read as retryable (no .status).
                return Promise.reject(new Error(NOT_QUEUED_MESSAGE));
              }
            );
          }

          // Non-retryable — parse error and reject. Two-argument .then(onFulfilled,
          // onRejected) — NOT a single-argument .then(onFulfilled) chained into a
          // separate catch handler — is load-bearing here: a rejected promise
          // returned from onFulfilled propagates to the *next* handler in the
          // chain, so a trailing catch would intercept the deliberate
          // Promise.reject(err) crafted below (with the Icelandic conflict
          // message from data.message/data.error) and silently replace it with
          // the generic 'Villa <status>' text — the message never reaches the
          // user. The two-arg form's second callback only ever fires when
          // response.json() itself fails to parse.
          return response.json().then(
            function (data) {
              const err = new Error(data.message || data.error || 'Villa ' + response.status);
              err.status = response.status;
              err.code = data.error; // the server's refusal code (G1.1, §5.18); undefined when absent
              err.data = data;
              return Promise.reject(err);
            },
            function () {
              const err = new Error('Villa ' + response.status);
              err.status = response.status;
              return Promise.reject(err);
            }
          );
        })
        .catch(function (err) {
          // Network failure (TypeError from fetch)
          if (isRetryableError(err) && !err.status) {
            return queueFailedSave(key, url, options).then(
              function () {
                return Promise.reject(err);
              },
              function () {
                // R7: nothing was queued, so the failure must not read as retryable.
                return Promise.reject(new Error(NOT_QUEUED_MESSAGE));
              }
            );
          }
          return Promise.reject(err);
        });
    }

    /**
     * Process any pending items in the queue (called on page load), once the signed-in person is known.
     * @returns {Promise<void>} never rejects; does nothing when nobody is signed in
     */
    function processQueue() {
      // The whole run is guarded: a throw from ready() or from the run itself resolves quietly.
      return Promise.resolve()
        .then(function () {
          return owner.ready();
        })
        .then(runProcessQueue)
        .catch(function () {});
    }

    function runProcessQueue(id) {
      if (stopped || typeof id !== 'string' || id === '') return;
      const queue = loadQueue();
      const nowMs = now();
      const active = [];
      const toPark = [];

      for (let i = 0; i < queue.length; i++) {
        const item = queue[i];
        // R8: the drafts' 7-day window bounds the queue too. An item created longer ago than that is dropped: not
        // parked, no toast, no onParked.
        if (nowMs - item.createdAt > PARKED_MAX_AGE_MS) continue;
        // R6: an item older than EXPIRY_MS or out of attempts is never replayed (a body that old must not
        // overwrite newer work), and the owner's page never drops it silently: under a key whose policy keeps
        // text it is parked, as an exhausted replay is (decision 28). A key with no such policy is dropped.
        if (nowMs - item.createdAt > EXPIRY_MS || item.attempts >= MAX_ATTEMPTS) {
          if (policyFor(item.key).parkRefused) toPark.push(item);
          continue;
        }
        active.push(item);
      }

      // Parked before the queue is rewritten. An item whose park did not reach storage (R9) or threw (R10, each
      // park guarded on its own) stays in the rewritten queue, unreplayed, for the next load; the run goes on.
      const unparked = [];
      for (let p = 0; p < toPark.length; p++) {
        let parked = false;
        try {
          parked = park(toPark[p], null, null, toPark[p].attempts);
        } catch {
          parked = false;
        }
        if (!parked) unparked.push(toPark[p]);
      }

      // Update queue: the active items and those that could not be parked, in their stored order
      saveQueue(
        queue.filter(function (item) {
          return active.indexOf(item) !== -1 || unparked.indexOf(item) !== -1;
        })
      );

      const parked = loadParked();
      const fresh = parked.filter(function (p) {
        return typeof p.parkedAt === 'number' && nowMs - p.parkedAt <= PARKED_MAX_AGE_MS;
      });
      if (fresh.length !== parked.length) saveParked(fresh);

      if (active.length > 0) {
        toast('Reyni að vista ' + unsavedPhrase(active.length) + '...', 'info');
        for (let j = 0; j < active.length; j++) {
          active[j].attempts++;
          executeRetry(active[j]);
        }
      }
    }

    /**
     * Number of items currently in the retry queue.
     */
    function pending() {
      return loadQueue().length;
    }

    /**
     * Check if an error is retryable.
     */
    function isRetryable(err) {
      return isRetryableError(err);
    }

    return {
      attempt: attempt,
      processQueue: processQueue,
      pending: pending,
      isRetryable: isRetryable,
      showToast: toast,
      setKeyPolicy: setKeyPolicy,
      takeParked: takeParked,
    };
  }

  // ── Browser wiring: real deps + the existing DOM toast ──
  if (typeof root !== 'undefined' && typeof root.document !== 'undefined') {
    // IR-18 part A (design two, row 1; approved by [USER] 2026-12-18). A passing notice stays 5 s, or 65 ms for each
    // character when that is longer, and at most 12 s. A lasting one stays until it is closed.
    const TOAST_MIN_MS = 5000;
    const TOAST_MS_PER_CHAR = 65;
    const TOAST_MAX_MS = 12000;
    const TOAST_FADE_MS = 400;
    let toastContainer = null;
    const toastText = new WeakMap(); // box → the text it shows
    const toastTimer = new WeakMap(); // box → the timer that takes it away

    function toastDuration(text) {
      return Math.min(TOAST_MAX_MS, Math.max(TOAST_MIN_MS, TOAST_MS_PER_CHAR * text.length));
    }

    // The frame lies across the top of the window, over the title bar, which never holds row text. It lies above the
    // two-tabs banner (tabGuard.js, z-index 9999) and lets clicks through; only a close button takes one. It has no
    // transform: a transform would make it the window of the fixed notices inside it, and squeeze each one to its
    // longest word. Inside it a notice is an ordinary block (common.css, #toast-container .toast). It is on the page from
    // the start as a status region; aria-atomic="false" has a screen reader read the notice that came, not all of them.
    function ensureContainer() {
      if (toastContainer) return toastContainer;
      toastContainer = document.getElementById('toast-container');
      if (!toastContainer) {
        toastContainer = document.createElement('div');
        toastContainer.id = 'toast-container';
        toastContainer.style.cssText =
          'position:fixed;top:4px;left:0;right:0;z-index:10000;display:flex;flex-direction:column;gap:0.5rem;align-items:center;pointer-events:none;';
        document.body.appendChild(toastContainer);
      }
      toastContainer.setAttribute('role', 'status');
      toastContainer.setAttribute('aria-atomic', 'false');
      return toastContainer;
    }

    function dismissToast(toast) {
      clearTimeout(toastTimer.get(toast));
      toastTimer.delete(toast);
      toast.classList.remove('show');
      setTimeout(function () {
        toast.remove();
      }, TOAST_FADE_MS);
    }

    // A lasting notice gets a close button: a cross drawn by common.css, so the notice's text stays what it says. Its
    // label is read now, not when this script ran: ui-strings.js loads after saveRetry.js.
    function makeLasting(toast) {
      clearTimeout(toastTimer.get(toast));
      toastTimer.delete(toast);
      if (toast.classList.contains('toast-lasting')) return;
      toast.classList.add('toast-lasting');
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'toast-close';
      if (typeof UI !== 'undefined' && UI.discussion)
        close.setAttribute('aria-label', UI.discussion.close);
      close.addEventListener('click', function () {
        dismissToast(toast);
      });
      toast.appendChild(close);
    }

    // The same text, while its box is still shown, adds no box: that box counts it (data-shown) and its time starts
    // again. Each text kept from a refused save also has its own message in its row, so nothing is lost.
    function shownBox(container, text, kind) {
      for (const el of container.children) {
        if (
          el.classList.contains('show') &&
          el.classList.contains('toast-' + kind) &&
          toastText.get(el) === text
        ) {
          return el;
        }
      }
      return null;
    }

    function domToast(message, type, persistent) {
      const container = ensureContainer();
      const text = String(message);
      const kind = type || 'info';
      let toast = shownBox(container, text, kind);
      if (toast) {
        toast.dataset.shown = String(Number(toast.dataset.shown) + 1);
      } else {
        toast = document.createElement('div');
        toast.className = 'toast toast-' + kind + ' show';
        toast.dataset.shown = '1';
        // §C307 A2: an error interrupts a screen reader; the frame's own role (status) lets any other notice wait.
        if (kind === 'error') toast.setAttribute('role', 'alert');
        toast.appendChild(document.createTextNode(text));
        toastText.set(toast, text);
        container.appendChild(toast);
      }

      if (persistent || toast.classList.contains('toast-lasting')) {
        makeLasting(toast);
      } else {
        clearTimeout(toastTimer.get(toast));
        toastTimer.set(
          toast,
          setTimeout(function () {
            dismissToast(toast);
          }, toastDuration(text))
        );
      }

      return toast;
    }

    // The frame is on the page before its first notice (this script runs at the end of the body).
    if (document.body) ensureContainer();
    else document.addEventListener('DOMContentLoaded', ensureContainer);

    // Fail closed when the userStorage helper did not load: no id, so nothing is queued or replayed.
    const owner = root.userStorage || {
      ready: function () {
        return Promise.resolve(null);
      },
      userId: function () {
        return null;
      },
      signedInNow: function () {
        return Promise.resolve(undefined);
      },
    };

    root.saveRetry = createSaveRetry({
      owner: owner,
      fetch: root.fetch.bind(root),
      storage: root.localStorage,
      setTimeout: root.setTimeout.bind(root),
      clearTimeout: root.clearTimeout.bind(root),
      now: function () {
        return Date.now();
      },
      toast: domToast,
      keyPolicies: DEFAULT_KEY_POLICIES,
    });

    // Auto-process queue on load (moved verbatim).
    if (root.document.readyState === 'loading') {
      root.document.addEventListener('DOMContentLoaded', root.saveRetry.processQueue);
    } else {
      root.setTimeout(root.saveRetry.processQueue, 1000);
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      createSaveRetry: createSaveRetry,
      DEFAULT_KEY_POLICIES: DEFAULT_KEY_POLICIES,
    };
  }
})(typeof window !== 'undefined' ? window : globalThis);
