# §C218: each person's unsaved text is kept for them alone, and the segment editor's accessibility fixes (IA-10, editor part)

- **Date:** 2026-12-11
- **Branch:** `feat/c218-drafts-by-user`, cut from `main` at `7aa5eb219`
- **Register items:** §C218 (its "drafts and queued saves are keyed by browser, not by user"), and the part of the
  2026-11-14 pointer's IA-10 that sits in the segment editor.
- **Size:** a short design, at [USER]'s request.
- **Deadline:** merged by **19 December 2026**, the last editor change before the B1 freeze ([USER] 2026-12-08,
  §C305). It changes segment-editor code, so B1's calibration on `main` and [USER]'s stopwatch re-run come after it.

## [USER]'s rulings this rests on

1. **2026-11-14, answer 3** (`docs/decisions/2026-11-14-interface-audit-answers.md`): "Drafts are stored per
   browser and not per user. On a shared school computer the next person could be offered them, so making more
   drafts waits until that is fixed."
2. **2026-12-11, scope:** of the editor items in the 19 December window, [USER] chose all four put to them; this
   one first, because it is the one in the instrumented segment editor: "§C218 + editor a11y".
3. **2026-12-11, approach:** "Keep each person's text, hidden from the others (option 1)."

## Why

Editors will work on shared school computers. Today the segment editor offers whatever unsaved text the browser
holds to whoever signs in next. Worse, a save that failed on the school's network is sent again with the next
person's sign-in. Measured on `main`'s code before the build (2026-12-11,
`test-results/c218-main-replay-probe-2026-12-11/`): the server answers the replay 200 and stores the first editor's
text as the second editor's pending edit. The second editor is also offered the first one's draft, and cancelling
that prompt deletes it. Where the replay is refused instead (an editor not assigned to the chapter; not measured),
by code read the page parks the text and offers it to the second editor. Either way the second editor gets the first
one's text.

## What exists (code read on `main` at `7aa5eb219`)

Five things are stored per browser, and none of their keys names a user:

| Namespace | Key today | Written and read by |
|---|---|---|
| segment drafts | `seg-draft:<book>/<chapter>/<module>:<tab>` | `segment-editor.js` (`draftKey`, `draftPrefix`) via `tabGuard.findNewestDraft` |
| figure drafts | `fig-draft:<book>/<chapter>/<module>:<tab>` | `figure-drafts.js` (`figDraftPrefix`, `figDraftKey`) |
| localization drafts | `loc-draft:<book>/…` | `localization-editor.js` (`edDraftKey`) |
| retry queue | `saveRetryQueue` (one array) | `saveRetry.js` (`STORAGE_KEY`) |
| parked saves | `saveRetryParked` (one array) | `saveRetry.js` (`PARKED_KEY`) |

- `saveRetry.processQueue` runs on `DOMContentLoaded` on every page that loads `saveRetry.js` (the segment editor
  and the localization editor), and replays each queued item with the browser's current cookie. A queued item
  records no user.
- An open tab's retry timer (`executeRetry`, up to `MAX_ATTEMPTS` with exponential backoff) also fires with whatever
  cookie the browser holds when it fires, so a sign-in in another tab changes who it saves as.
- `tabGuard.cleanupStaleDrafts` removes entries older than 7 days in the three draft namespaces, matched by prefix
  (`DRAFT_PREFIXES`). The queue and parked lists expire their own items only when `processQueue` runs.
- The page learns who is signed in from `GET /api/auth/me` (`user.id`, the provider id; a visitor has one too).
  `layout.js` caches that answer in `sessionStorage` for 60 seconds; `segment-editor.js`'s `checkAuth` fetches it
  uncached.

## Goals

- No page offers, restores or replays text stored under another signed-in person.
- A person's text stays theirs: their drafts, figure drafts, localization drafts, queued saves and parked saves come
  back when they sign in again on that browser, within the existing 7 days.
- A queued save is never sent under another person's sign-in, including from a timer already running in an open
  tab when someone else signs in.
- Nothing accumulates forever: every namespace, other people's entries and entries written before this change
  included, stays bounded by the 7-day sweep.
- The segment editor's four unnamed selects get accessible names, and its scrolling text boxes can be reached and
  scrolled from the keyboard.

## Non-goals

- **Hidden, not secret.** Someone who opens the browser's developer tools on a shared computer can still read
  another person's stored text, as today. Encrypting it would need a key the next person cannot get, which means a
  server round trip per draft. [USER] chose "hidden from the others".
- §C218's other left items, among them the three-choice Back dialog, which replaces a native dialog the ticks wrap
  and so needs a protocol ruling first.
- **B1's tick entries (`research-ticks:<sessionId>`).** They hold a session id and sequence numbers and no text, and
  the server already ignores another editor's sessions: `writeSession` (`server/services/researchTicks.js`) skips a
  `prevSessions` entry whose `editor_key` is not the caller's. Unchanged, and they are instrumented B1 code.
- What a draft holds, and how a restore merges it.
- IA-10 on other pages, and the four low-contrast status colours (separate work; the colours need [USER]'s word,
  because the shared CSS they live in reaches the editor too).

## Anti-goals

- Losing a person's text because someone else signed in (option 2, rejected).
- Changing what B1's ticks record: no native dialog is replaced and none is added, and every id and class that E2E
  and `server/e2e/b1-calibration.spec.js` select on stays.
- A replay that drops a save without keeping it for its owner.

## Approaches

1. **Keep each person's text, hidden from the others. Picked by [USER].** One small helper puts the signed-in
   person's id into every key, and the five places go through it. A person's text waits for them; nobody else is
   offered it. One place to get right, which fits §C305's "one derivation per concept".
2. **Wipe on change of person.** Remember the last person; when someone else loads a page, delete everything.
   Simpler and leaves nothing behind, but a person loses unsaved work whenever someone else signs in first.
   Rejected for that.

## Design (decided)

1. **One helper, `server/public/js/user-storage.js`.** It is written as `saveRetry.js` is: a browser global plus a
   CommonJS factory that Vitest drives with fakes. It learns the signed-in person's id once per page from an
   **uncached** `GET /api/auth/me` (never `layout.js`'s 60-second cache, which can outlive a sign-out in the same
   tab), and builds keys from it.
2. **Key shape: the namespace stays first, so the sweep's prefixes still match.**
   - `seg-draft:u=<id>:<book>/<chapter>/<module>:<tab>`, and the same for `fig-draft:` and `loc-draft:`;
   - `saveRetryQueue:u=<id>:` and `saveRetryParked:u=<id>:`;
   - `<id>` is `encodeURIComponent(user.id)`.

   A key written before this change (`seg-draft:<book>/…`, a bare `saveRetryQueue`) never matches a scoped prefix,
   so it is offered to nobody and replayed for nobody.
3. **Nothing touches a scoped key before the id is known.** The queue's page-load replay waits for it. If the id
   cannot be learned (no sign-in), nothing is offered and nothing is replayed, and an editor page goes to sign-in as
   `checkAuth` already does.
4. **Before each replay, the queue asks who is signed in now** (uncached `/api/auth/me`). If it is not the person
   whose queue this is, the replay does not fire, the item stays in its owner's queue, and this tab stops replaying.
   This costs one extra request per replay, and replays are rare. A window of milliseconds between that answer and
   the replay's own request remains; accepted.
5. **The sweep covers everything.** `tabGuard.cleanupStaleDrafts` keeps its draft namespaces and gains the two
   queue namespaces: items older than 7 days are removed from every person's queue and parked list, and a
   pre-change bare key goes once all its items are older than 7 days. The test asserts the consequence (a stale
   entry is actually removed), as the existing figure-draft pin does.
6. **Accessibility in the segment editor (IA-10, editor part):**
   - `for` on the three visible filter labels (Sýna, Staða, Flokkur) that sit beside `#filter-type`,
     `#filter-status` and `#filter-category`;
   - `aria-label` on `#preview-track`, which has no visible label: proposed **"Útgáfa til forskoðunar"**, for
     [USER] to approve;
   - `tabindex="0"` on both `.segment-content` cells of a row (the boxes cap at 200 px and scroll), as #367's branch
     did at `614b2a9d8`. It adds two tab stops per row; making only overflowing boxes focusable would need a
     measurement after every render, so it is left for later.

## Testing

- **Vitest:**
  - the helper's keys and its id lookup, with a fake fetch;
  - `createSaveRetry` with fake storage, fetch and timers:
    - one person's queue is not replayed on a page loaded as another;
    - a running timer's replay is stopped when the person changed;
    - the control: the owner's replay still lands;
  - the sweep removes stale scoped and pre-change entries and keeps fresh ones.
- **E2E**, one browser context, switching people with `loginAs` (`server/e2e/helpers/auth.js`):
  - **Drafts:** A leaves a unit with a draft, B opens the same unit, and no draft is offered. Control: A comes
    back, and the draft is offered.
  - **Queue:** A's save is made to fail so it queues. Then:
    - signed in as B and reloaded, the save route receives nothing from B's session;
    - control: back as A, the replay lands as A.
- Each null is paired with a control that proves the thing tested for happened (CLAUDE.md, test notes).
- The B1 calibration spec must still pass; CI runs it in the e2e job.

## Left to the builder

- How the helper exposes readiness (a promise or a callback), as long as nothing touches a scoped key early.
- Whether `localization-editor.js` fetches the id itself or uses the helper's lookup.
- Test file names, and where the pre-change queue rule sits in the sweep.

## After merge

[USER]'s deploy → the calibration on `main` at the freeze code (freeze step 1) → [USER]'s stopwatch re-run at the
deployed commit (step 2) → the freeze PR (step 5).
