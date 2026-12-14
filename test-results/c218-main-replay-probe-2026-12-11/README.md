# §C218: what `main` does with one person's queued save after another person signs in (2026-12-11)

The plan's Task 4 step 4 asked for this measurement on unmodified code before the build. It was taken first, at
`feat/c218-drafts-by-user` `0622f6a3e`, whose `server/` is byte-identical to `main` at `7aa5eb219`
(`git diff --stat 7aa5eb219 0622f6a3e -- server/` is empty).

## Method

`probe.spec.js` drives the real segment editor against the E2E web server (throwaway database), in one browser
context, as two admins with distinct ids and usernames (`loginAs`, `server/e2e/helpers/auth.js`):

1. A opens `__e2e-fixture__` chapter 1 `m68664` by deep link, appends a unique sentinel to one row and saves. A
   `page.route` on `**/edit` answers that POST 500, so `saveRetry` queues it under the bare `saveRetryQueue` key.
2. The probe waits until `saveRetryQueue` holds the sentinel, signs the second person in (a new `auth_token`
   cookie), asserts the queue still holds the sentinel, and reloads. A's timers die with the page.
3. Once the second page has loaded, the route stops answering 500, so a replay reaches the real server under
   whoever is signed in. The probe waits up to 12 s, past the 4 s longest backoff.
4. It records each POST to the save route (phase, whether it carried the sentinel, `replayed`, and the JWT `sub`
   in its Cookie header), each response to a sentinel-bearing POST, every dialog, the toasts, the
   `seg-draft`/`saveRetry` keys in `localStorage`, and the row's edits from the module GET.

Two arms: **cross** (the second person is B) and **control** (the second person is A again). Dialogs other than
`beforeunload` are dismissed.

Re-run: copy `probe.spec.js` into `server/e2e/`, then from `server/`:

```bash
C218_PROBE_OUT=<dir> npx playwright test --config=e2e/playwright.config.js e2e/probe.spec.js --project=chromium
```

## Result (`result-cross.json`, `result-control.json`)

| | cross: B reloads | control: A reloads |
|---|---|---|
| replay POST carried the sentinel | yes, `replayed: true` | yes, `replayed: true` |
| JWT `sub` in the replay's Cookie | **B's** (78995) | A's (77995) |
| server's answer | **200** | 200 |
| where the text ended | **pending edit #1, `editor_username` `c218-b-…`, `editor_id` 78995** | pending edit #2, A's |
| toast on the second page | "Reyni að vista 1 óvistaðar breytingar…", then "Vista tókst eftir endurtilraun" | the same |
| dialog on the second page | confirm: "Fundust 1 óvistuð drög frá síðustu lotu. Endurheimta? (Ef hætt er við er drögunum eytt.)" | the same |
| `seg-draft` keys | none before the reload; none after the prompt was cancelled | the same |
| queue afterwards | `[]` | `[]` |

So, on `main`:

- **A queued save is replayed under the next person's sign-in and stored as that person's edit.** The server
  answers 200; nothing is refused and nothing is parked. The edit enters the editing record attributed to B.
- **The next person is offered the previous person's draft.** No `seg-draft` key existed when B signed in: A's page
  wrote the draft as it unloaded, and B's page offered it (the prompt counts 1; the probe did not read the draft's
  text). Cancelling left no `seg-draft` key, so B's "no" deleted A's draft, as the prompt says it will. Accepting
  was not driven.
- The control shows the same path attributes to A when A is the one who reloads, so the difference in the cross arm
  comes from the change of person, not from the probe.

## Blind spots

- **Admin role, fixture book only.** An `editor` who is not assigned to the chapter, in a book where assignment is
  enforced, may be refused instead; by code read the refused replay is then parked and offered to that person at
  their next open of the unit. Not measured.
- B1's research capture was not examined (the fixture book is not a study book), and no research data was read.
- One run per arm. The draft's contents were never read (it was written during the unload, after the probe's
  storage snapshot), and the accept branch of the prompt was not driven.
