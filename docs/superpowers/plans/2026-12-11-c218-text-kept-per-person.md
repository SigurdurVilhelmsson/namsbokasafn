# §C218: each person's unsaved text kept for them alone, and the editor's IA-10 fixes — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Drafts, figure drafts, localization drafts, queued saves and parked saves are stored under the signed-in person's id, offered and replayed only to that person. A queued save is never sent under someone else's sign-in. The segment editor's four unnamed selects and its scrolling text boxes become reachable by assistive technology and the keyboard.

**Architecture:** One new browser helper, `server/public/js/user-storage.js` (UMD, like `saveRetry.js`), learns the signed-in id from an uncached `GET /api/auth/me` and builds every storage key as `<namespace>u=<encodeURIComponent(id)>:…`. `saveRetry.js` takes the helper as an injected `owner` dependency, reads and writes only its owner's queue, and asks who is signed in before each replay. `tabGuard.js`'s 7-day sweep gains the two queue namespaces.

**Tech Stack:** vanilla browser JavaScript (no bundler), CommonJS factories for Vitest, Playwright E2E (`server/e2e/`).

**Spec:** [`docs/superpowers/specs/2026-12-11-c218-text-kept-per-person-design.md`](../specs/2026-12-11-c218-text-kept-per-person-design.md)

## Global Constraints

- **Deadline:** merged by **19 December 2026** (the last editor change before the B1 freeze).
- **Key shape:** `scopedNamespace(ns, id) = ns + 'u=' + encodeURIComponent(id) + ':'`, for the namespaces `'seg-draft:'`, `'fig-draft:'`, `'loc-draft:'`, `'saveRetryQueue:'`, `'saveRetryParked:'`. The namespace comes first, so `tabGuard`'s prefix sweep keeps matching.
- **Identity** comes from `GET /api/auth/me` fetched with `cache: 'no-store'`, never from `layout.js`'s `sessionStorage` `authCache`. `user.id` may be a number in tests: always `String(user.id)`.
- **The 7-day window** is `tabGuard`'s `DRAFT_MAX_AGE_MS` (7 × 24 × 60 × 60 × 1000). Use it; do not add a second constant.
- **B1:** no native dialog is replaced or added. Every id and class that E2E and `server/e2e/b1-calibration.spec.js` select on stays. The calibration must pass at the end.
- **Module systems:** client files are plain scripts with a CommonJS export for tests (copy `saveRetry.js`'s `(function (root) { … })` shape). Test files `import` vitest and use `createRequire(import.meta.url)` (copy the header of `server/__tests__/saveRetryQueue.test.js`).
- **Icelandic:** the one new UI string, `aria-label="Útgáfa til forskoðunar"`, needs [USER]'s approval before merge.
- **Gates:** `npm test` (root), `npm run lint`, `npm run format:check`, and `cd server && npm run test:e2e` all pass. CI also runs the calibration.

## Review Focus

1. **Clicking a segment's text still opens its edit box with the cursor in it**, now that `.segment-content` is focusable (a click focuses a `tabindex` element). → Task 6, E2E.
2. **The same person in a second tab or after F5 is still offered their own draft** (the control in every two-person test). → Task 4, E2E control arm.
3. **`/api/auth/me` fails once at page load:** `ready()` must not memoize a failure, or the whole page runs with drafts off. → Task 1, unit test.
4. **A pre-change bare `saveRetryQueue` holding an item** is neither replayed nor left forever. → Task 2 (not replayed) and Task 3 (swept).
5. **The replay check's lookup fails (network down):** an unknown answer is "not the owner", so nothing is sent; the item stays. → Task 2, unit test.

---

### Task 1: The `userStorage` helper

**Files:**
- Create: `server/public/js/user-storage.js`
- Modify: `server/views/segment-editor.html` (script tag before `/js/saveRetry.js`, line ~2289); `server/views/localization-editor.html` (same, line ~2083)
- Test: `server/__tests__/userStorage.test.js`

**Interfaces:**
- Produces (CommonJS `module.exports` and browser `window.userStorage`, created with the real `fetch`):
  - `scopedNamespace(namespace: string, userId: string): string`. Throws `TypeError` unless `userId` is a non-empty string.
  - `createUserStorage({ fetch, setTimeout }) → { ready(): Promise<string|null>, userId(): string|null, scope(namespace: string): string, signedInNow(): Promise<string|null|undefined> }`
    - `ready()`: at most 3 tries of `fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' })`, 1 s apart. An HTTP-ok JSON answer is definitive: the id (`authenticated && user` → `String(user.id)`) or `null`, memoized. If all 3 fail, it resolves `null` **without** memoizing, so the next call asks again.
    - `userId()`: the memoized id, or `null`.
    - `scope(ns)`: `scopedNamespace(ns, userId())`, so it throws before an id is known.
    - `signedInNow()`: one fresh lookup, never memoized. `undefined` when the request fails.

- [ ] **Step 1: Write the failing tests** in `userStorage.test.js` (fake `fetch` and an immediate `setTimeout`):
  - `scopedNamespace('seg-draft:', 'a b')` → `'seg-draft:u=a%20b:'`; `scopedNamespace('x:', '')` and `scopedNamespace('x:', null)` throw `TypeError`;
  - `ready()` resolves `'99997'` for `{authenticated: true, user: {id: 99997}}`, and a second `ready()` makes no second request;
  - `ready()` resolves `null` for `{authenticated: false}`, memoized;
  - **Review Focus 3:** with fetch rejecting 3 times, `ready()` resolves `null` and a later `ready()` with a now-working fetch resolves the id (4 requests total);
  - `scope('fig-draft:')` throws before `ready()`, and returns `'fig-draft:u=99997:'` after;
  - `signedInNow()` requests every call, resolving `'A'`, then `'B'` as the fake's answer changes, and `undefined` when fetch rejects.
- [ ] **Step 2:** `npx vitest run server/__tests__/userStorage.test.js` → FAIL (`Cannot find module '../public/js/user-storage'`).
- [ ] **Step 3:** Implement `user-storage.js` and add `<script src="/js/user-storage.js"></script>` directly before `<script src="/js/saveRetry.js"></script>` in both views.
- [ ] **Step 4: Add a load-order test** to `userStorage.test.js`: in each of the two views, `html.indexOf('<script src="/js/user-storage.js"></script>')` is `> -1` and less than the index of `saveRetry.js`, `tabGuard.js` and (segment editor only) `figure-drafts.js`. Copy the `indexOf` shape of `server/__tests__/unitRows.test.js:429`.
- [ ] **Step 5:** `npx vitest run server/__tests__/userStorage.test.js` → PASS. `npm run lint && npm run format:check` → clean.
- [ ] **Step 6: Commit** `feat(editor): userStorage, the signed-in person's id for storage keys (§C218)`.

### Task 2: `saveRetry` keeps each person's queue and asks before it replays

**Files:**
- Modify: `server/public/js/saveRetry.js` (`STORAGE_KEY`/`PARKED_KEY` at lines 30 and 37, `attempt` at 381, `executeRetry` at ~279, `processQueue` at 464, `takeParked` at 159, browser wiring at ~557)
- Test: `server/__tests__/saveRetryQueue.test.js`

**Interfaces:**
- Consumes: `scopedNamespace` (Task 1); in the browser, `root.userStorage`.
- Produces: `createSaveRetry(deps)` gains `deps.owner: { ready(): Promise<string|null>, userId(): string|null, signedInNow(): Promise<string|null|undefined> }` (the Task 1 helper fits it as it is). The public API (`attempt`, `processQueue`, `pending`, `isRetryable`, `showToast`, `setKeyPolicy`, `takeParked`) keeps its names and arguments.
  - **The owner is read at use time, never latched at construction.** Each storage read or write builds its key from `owner.userId()` at that moment: `scopedNamespace('saveRetryQueue:', id)` and `scopedNamespace('saveRetryParked:', id)`. A first `ready()` that failed therefore does not switch queueing off for the page.
  - With `owner.userId()` null at that moment: a load returns `[]` and a save writes nothing.
  - The failure path of `attempt` awaits `owner.ready()` before it queues or parks. If the id is still `null`, it rejects as a non-retryable failure (no queue, no park). On an editor page that branch is unreachable, because a unit opens only after `ready()` returned an id (Tasks 4 and 5).
  - `processQueue()` returns a promise and runs only after `owner.ready()`.
  - `executeRetry` calls `owner.signedInNow()` before its `fetchFn`. If the answer `!== owner.userId()`, it fires nothing, clears every `activeTimers` entry, and sets a flag that makes later `executeRetry` and `processQueue` calls in this instance no-ops. Queue and parked storage are left as they are.
  - Browser wiring passes `owner: root.userStorage`. If `root.userStorage` is missing, it passes an owner whose `ready()` resolves `null` (fail closed).

- [ ] **Step 1: Update the harness.** `makeHarness({ clock, keyPolicies, owner = 'A', signedIn = () => 'A' })` passes `owner: { ready: () => Promise.resolve(owner), userId: () => owner, signedInNow: () => Promise.resolve(signedIn()) }` (a test may make `owner` change over time). `queue()` reads `scopedNamespace('saveRetryQueue:', 'A')`. Await `processQueue()` where a test calls it. Existing tests must still pass unchanged otherwise.
- [ ] **Step 2: Write the failing tests** (new `describe('saveRetry keeps each person\'s queue (§C218)')`):
  - `a page loaded as B does not replay A's queued save`: storage holds A's scoped queue with one item; harness `owner: 'B'`; `await processQueue(); await fireAllTimers()` → `fetchCalls.length === 0`, and A's queue still holds the item. **Control:** the same storage with `owner: 'A'` → exactly 1 fetch to the item's url;
  - `a running timer does not replay once someone else is signed in`: owner A; a 500 queues an item; `signedIn` now returns `'B'`; `fireAllTimers()` → no fetch after the first, and the queue still holds the item. **Control:** with `signedIn` still `'A'`, the replay fetch happens;
  - **Review Focus 5:** `an unknown answer is not the owner`: `signedInNow` resolves `undefined` → no replay fetch, the item stays;
  - `a parked save is taken only by its owner`: park an item as A (a 4xx refusal path the existing tests use); harness B's `takeParked(prefix)` → `[]`; A's → the item;
  - **Review Focus 4, first half:** `a pre-change bare saveRetryQueue is never replayed`: store `'saveRetryQueue'` with an item; owner A; process; no fetch; the bare key is untouched;
  - `with no one signed in, nothing is queued`: `owner: null`; a 500 → the promise rejects and no key starting `saveRetryQueue` exists;
  - `a failed first lookup does not switch queueing off`: the owner fake answers `null` until a test flips it to `'A'` (as an unmemoized failure then a success would); after the flip, a 500 queues under `saveRetryQueue:u=A:`.
- [ ] **Step 3:** `npx vitest run server/__tests__/saveRetryQueue.test.js` → the new tests FAIL.
- [ ] **Step 4:** Implement it in `saveRetry.js`. In the CommonJS branch, `require('./user-storage').scopedNamespace`; in the browser, `root.userStorage.scopedNamespace`.
- [ ] **Step 5:** `npx vitest run server/__tests__/saveRetryQueue.test.js server/__tests__/activityTicks.test.js server/__tests__/clientMessageContracts.test.js server/__tests__/editorSessionIdBodies.test.js` → PASS. Lint and format clean.
- [ ] **Step 6: Commit** `feat(editor): a queued save replays only for the person who made it (§C218)`.

### Task 3: The 7-day sweep covers every person's queue

**Files:**
- Modify: `server/public/js/tabGuard.js` (`cleanupStaleDrafts`, lines ~120–160)
- Test: `server/__tests__/tabGuardSweep.test.js` (new; copy the globals set-up and teardown of `figureDrafts.test.js:149-176`)

**Interfaces:**
- Produces: `cleanupStaleDrafts` also handles keys equal to `'saveRetryQueue'` or `'saveRetryParked'`, or starting with `'saveRetryQueue:'` or `'saveRetryParked:'`.
  - It keeps the array items whose age field (`createdAt` for the queue, `parkedAt` for the parked list) is a number within `DRAFT_MAX_AGE_MS` of now.
  - It removes the key when nothing is kept or the value is not an array (corrupt), and writes the filtered array back only when it changed.
  - `DRAFT_PREFIXES` stays as it is.

- [ ] **Step 1: Write the failing tests**, each asserting the consequence on storage after `require('../public/js/tabGuard')`:
  - a stale `seg-draft:u=B:bok/3/m1:t1` is removed, and a fresh `seg-draft:u=B:bok/3/m1:t2` stays (scoped drafts are swept as before);
  - `saveRetryQueue:u=B:` holding one item 8 days old and one fresh keeps exactly the fresh one;
  - `saveRetryParked:u=B:` whose items are all 8 days old is removed;
  - **Review Focus 4, second half:** a bare `saveRetryQueue` whose items are all stale is removed. **Control:** a bare `saveRetryParked` with one fresh item stays, byte for byte;
  - a `saveRetryQueue:u=C:` holding `'not json'` is removed.
- [ ] **Step 2:** `npx vitest run server/__tests__/tabGuardSweep.test.js` → FAIL.
- [ ] **Step 3:** Implement it in `tabGuard.js`. Collect keys before mutating, as the current sweep does.
- [ ] **Step 4:** `npx vitest run server/__tests__/tabGuardSweep.test.js server/__tests__/figureDrafts.test.js` → PASS.
- [ ] **Step 5: Commit** `feat(editor): the 7-day sweep reaches every person's queued and parked saves (§C218)`.

### Task 4: The segment editor and its figure drafts use per-person keys

**Files:**
- Modify: `server/public/js/figure-drafts.js` (`figDraftPrefix`, `figDraftKey`, lines 36–45); `server/public/js/segment-editor.js` (`draftKey` 146, `draftPrefix` 159, `loadModule` 825, figure call sites ~1132 and ~1187)
- Modify tests: `server/__tests__/figureDrafts.test.js`; `server/e2e/editor-lifecycle.spec.js` (planted key at ~413; the `'saveRetryQueue'` removal at ~530); `server/e2e/opening-unrecorded.spec.js` (~82–105, ~327); `server/e2e/served-base-client.spec.js` (the bare `'saveRetryParked'` it plants and reads at ~819, ~1078, ~1111, ~1142, ~1175, ~1184). Census `grep -rnaE "seg-draft|saveRetryQueue|saveRetryParked|fig-draft|loc-draft" server/e2e`, uncut, on `7aa5eb219`: those three files plus `unsaved-text.spec.js`, whose two `startsWith('seg-draft:')` matches need no change
- Create: `server/e2e/drafts-per-person.spec.js`

**Interfaces:**
- Consumes: `userStorage.ready()`, `userStorage.scope(ns)`, `userStorage.userId()` (Task 1); `scopedNamespace` in `figure-drafts.js`'s CommonJS branch.
- Produces:
  - `figDraftPrefix(userId, book, chapter, moduleId)` → `scopedNamespace('fig-draft:', userId) + book + '/' + chapter + '/' + moduleId + ':'`;
  - `figDraftKey(userId, book, chapter, moduleId, tabId)` = that prefix plus `tabId`;
  - `segment-editor.js`'s `draftKey()`/`draftPrefix()` build from `userStorage.scope('seg-draft:')`;
  - `loadModule` awaits `userStorage.ready()` before the code that restores drafts (line ~865). If it resolves
    `null`, `loadModule` sends the browser to `/api/auth/login?redirect=…` exactly as `checkAuth`'s `catch` does
    (line ~673) and opens nothing. A page that cannot confirm who is signed in goes to sign-in; that needs no new string.

- [ ] **Step 1: Update `figureDrafts.test.js`** to the new signatures: a prefix built for `'A'` must not be a prefix of a key built for `'B'`. Run it: FAIL.
- [ ] **Step 2:** Implement the `figure-drafts.js` change. Run: PASS.
- [ ] **Step 3: Write the E2E spec** `drafts-per-person.spec.js`, in one browser context, with person ids `70000 + (RUN_ID % 10000)` and `71000 + …`, in the style of `concurrent-editing.spec.js:25-26`:
  - `a draft is offered only to the person who typed it`:
    - A (`loginAs(page, 'admin', A)`) opens a unit, types a unique sentinel into a segment, and waits for a `localStorage` key starting with `await page.evaluate(() => userStorage.scope('seg-draft:'))` whose value holds the sentinel;
    - B (`loginAs` with B, then reload) opens the same unit. No restore prompt fires (count `page.on('dialog')` events), and the sentinel is not on the page;
    - **control:** A again, reload. The restore prompt fires, and after accepting it the sentinel is in the row.
  - `A's failed save is not sent under B's sign-in`. **The order matters:** while A's tab lives, its own timer
    would replay the save as A.
    - A makes the save route answer 500 with `page.route` and saves a sentinel, so a key starting
      `saveRetryQueue:u=` holds it;
    - **just before switching, assert A's queue key still holds the sentinel.** Under the 500, A's own tab keeps
      retrying and moves the item to the parked list at `MAX_ATTEMPTS`, after which the test would pass vacuously;
    - **still 500**, B signs in and reloads; the reload ends A's timers;
    - only once B's page has loaded is the route unblocked, so a wrong replay would succeed and be seen. Waiting 8 s
      (past the 1 s + 2 s + 4 s backoff), no request body to the save route contains the sentinel, and A's queue key
      still holds it;
    - **control:** A signs in and reloads. A save request holding the sentinel arrives, and it answers ok.
- [ ] **Step 4: Run it before Step 5:** `cd server && npx playwright test --config=e2e/playwright.config.js e2e/drafts-per-person.spec.js` → the drafts case FAILS (B is offered A's draft). The queue case already passes here, because Task 2 scoped the queue. Its red on unmodified code is the measurement taken on 2026-12-11, before Task 1 (`test-results/c218-main-replay-probe-2026-12-11/`): B's replay was answered 200 and stored as B's pending edit. ✏️ *Rewritten 2026-12-11: the step had asked for that measurement here, but by Task 4 no unmodified code is left, and the spec as written cannot run on `main` (`userStorage` does not exist there).*
- [ ] **Step 5:** Implement the `segment-editor.js` changes.
- [ ] **Step 6: Update the existing E2E specs** that plant or read today's key shapes. Build each key in the page from `userStorage.scope('seg-draft:')` / `userStorage.scope('saveRetryParked:')`. The cleanup at `editor-lifecycle.spec.js:530` removes every key starting `'saveRetryQueue'`. A `startsWith('seg-draft:')` match needs no change.
- [ ] **Step 7:** `cd server && npx playwright test --config=e2e/playwright.config.js e2e/drafts-per-person.spec.js e2e/editor-lifecycle.spec.js e2e/opening-unrecorded.spec.js e2e/served-base-client.spec.js e2e/unsaved-text.spec.js e2e/figure-review.spec.js` → PASS. `npx vitest run server/__tests__/figureDrafts.test.js server/__tests__/segmentSaveState.test.js` → PASS.
- [ ] **Step 8: Commit** `feat(editor): the segment editor offers drafts only to the person who typed them (§C218)`.

### Task 5: The localization editor's drafts use per-person keys

**Files:**
- Modify: `server/public/js/localization-editor.js` (`edDraftKey` 257, `edDraftPrefix` 270, `edLoadModule` 487)
- Test: `server/e2e/localization-editor.spec.js` if it already opens a module, else `server/__tests__/userStorage.test.js`

**Interfaces:**
- Consumes: `userStorage.ready()`, `userStorage.scope('loc-draft:')` (Task 1).
- Produces: `edDraftKey()`/`edDraftPrefix()` build from `userStorage.scope('loc-draft:')`; `edLoadModule` awaits `userStorage.ready()` before `edRestoreDraft()` (line ~546), and on `null` goes to sign-in as Task 4's `loadModule` does.

- [ ] **Step 1: Write the failing test.**
  - If `localization-editor.spec.js` opens a module: the two-person case from Task 4 (A's localization draft is not offered to B), with A's return as the control.
  - Otherwise, a static test in `userStorage.test.js`: `localization-editor.js` holds no `'loc-draft:'` literal outside a `userStorage.scope(` call. Its control is the same check finding one bare literal in a fixture string.
- [ ] **Step 2:** Run it → FAIL.
- [ ] **Step 3:** Implement it.
- [ ] **Step 4:** Run it → PASS; `cd server && npx playwright test --config=e2e/playwright.config.js e2e/localization-editor.spec.js e2e/localization-category.spec.js` → PASS.
- [ ] **Step 5: Commit** `feat(localization): drafts kept per person (§C218)`.

### Task 6: The segment editor's accessibility fixes (IA-10, editor part)

**Files:**
- Modify: `server/views/segment-editor.html` (`#preview-track` ~2094; the three labels ~2166–2187); `server/public/js/segment-editor.js` (the two `class="segment-content"` cells in the row template)
- Test: `server/e2e/segment-editor.spec.js` (add cases); `server/__tests__/editorA11yNames.test.js` (new, a static pin)

**Interfaces:**
- Produces:
  - `<label for="filter-type">`, `<label for="filter-status">`, `<label for="filter-category">` (their text unchanged: "Sýna:", "Staða:", "Flokkur:");
  - `aria-label="Útgáfa til forskoðunar"` on `#preview-track`;
  - `tabindex="0"` on both `.segment-content` divs of a row. Ids and classes are unchanged.

- [ ] **Step 1: Write the failing tests:**
  - **static** (`editorA11yNames.test.js`): each of `filter-type`, `filter-status`, `filter-category` has a `<label for="<id>">` in the HTML; `#preview-track`'s tag carries `aria-label="Útgáfa til forskoðunar"`; every `class="segment-content"` in `segment-editor.js` sits in a tag carrying `tabindex="0"`, and there are exactly 2 of them;
  - **E2E** (`segment-editor.spec.js`, with a unit open):
    - `page.getByLabel('Sýna:')`, `getByLabel('Staða:')`, `getByLabel('Flokkur:')` and `getByLabel('Útgáfa til forskoðunar')` each resolve to the expected id;
    - pressing Tab from a row's first control reaches a `.segment-content`;
    - **Review Focus 1:** clicking a row's Icelandic `.segment-content` opens that row's edit box with focus in its textarea, as on `main`.
- [ ] **Step 2:** Run both → FAIL.
- [ ] **Step 3:** Implement the HTML and template changes.
- [ ] **Step 4:** `npx vitest run server/__tests__/editorA11yNames.test.js server/__tests__/editorNoInlineHandlers.test.js` and `cd server && npx playwright test --config=e2e/playwright.config.js e2e/segment-editor.spec.js` → PASS.
- [ ] **Step 5: Commit** `fix(editor): names for four selects and keyboard-reachable text boxes (IA-10)`.

### Task 7: The whole branch

- [ ] **Step 1:** From the repo root: `npm test`, `npm run lint`, `npm run format:check` → all pass. Read the summary line, not a piped tail (memory: pipe exit code).
- [ ] **Step 2:** `cd server && npm run test:e2e` → passes; then `npm run test:e2e:calibration` → passes (freeze step 1 runs again on `main` after merge; this only shows the branch does not break it).
- [ ] **Step 3:** `git status --porcelain` is empty, and `git diff origin/main --stat` touches only the files this plan names, the spec, the plan, the register and `test-results/c218-main-replay-probe-2026-12-11/`.
- [ ] **Step 4: The PR body** says it must merge by 19 December. It names [USER]'s pending approval of "Útgáfa til forskoðunar", and states the two known limits:
  - hidden, not secret (developer tools);
  - entries written before the change are never offered and go at the 7-day sweep.
