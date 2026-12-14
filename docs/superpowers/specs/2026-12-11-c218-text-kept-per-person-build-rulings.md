# §C218 — rulings made during the build (2026-12-11 → 2026-12-12)

> **Frozen record, written 2026-12-12.** Companion to
> [`2026-12-11-c218-text-kept-per-person-design.md`](2026-12-11-c218-text-kept-per-person-design.md) and the plan
> [`../plans/2026-12-11-c218-text-kept-per-person.md`](../plans/2026-12-11-c218-text-kept-per-person.md).
> Code comments and tests cite these as `§C218 R<n>`. They were made by the build's controller where the spec and
> plan were silent or wrong, except the approvals in § 1 and the answers in § 5, which are [USER]'s. Status lives in the register,
> not here.

## 1. [USER]'s approvals (2026-12-11, in session)

- **`aria-label="Útgáfa til forskoðunar"`** on the segment editor's `#preview-track` select (IA-10).
- **`Vista mistókst. Vinsamlegast reyndu aftur.`** for a failed save that is not queued (R7).
- **Singular "tilraun":** every toast that says `eftir N tilraunir` says `eftir 1 tilraun` when N is 1 — the
  park toast and the drop toasts alike.

## 2. Rulings

| Id | What was decided | Why | Cost if wrong |
|---|---|---|---|
| R1 | `window.userStorage` is the instance built on the real `fetch` and carries `scopedNamespace` as a property. | Later tasks read it in the browser. | One extra property on a global. |
| R2 | The new E2E specs take their rows by a new named claim in `PAST_BLOCK_CLAIMS`; two admins with distinct ids **and** usernames. | The editor tells edits apart by username; claims keep sibling specs off the row. | A flaky CI run. |
| R3 | Between Tasks 2 and 4, specs that plant bare queue keys are expected red; no full E2E before Task 4. | The keys change shape in Task 2 and the specs in Task 4. | None. |
| R4 | The new specs' login ids are 30000/31000 (+ run id) for the segment editor and 32000/33000 for the localization editor; the plan's 70000/71000 collided exactly with another spec's range. | Clock ranges must not overlap. | A rare cross-spec flake. |
| R5 | An **unknown** answer to "who is signed in now" does not stop a person's queue: that replay sends nothing and counts as one failed attempt; only a definite other person, or nobody, stops it. | An outage that queues a save usually fails the sign-in check too; stopping on "unknown" switched the queue off in its main use. | During a long outage the text is parked back into its owner's pane after a few seconds. |
| R6 | On its owner's page, a queued item that is expired or out of attempts is **parked** (offered back), not dropped, where the key has a keep-text policy. | The spec promises queued text comes back within 7 days. | An owner returning after an hour sees an old text offered back. |
| R7 | A failed save that is **not** queued (no owner, or a stopped queue) rejects with `Vista mistókst. Vinsamlegast reyndu aftur.`, built from two existing strings; approved (§ 1). | No new string without approval. | — |
| R8 | At load, a queue item older than 7 days is dropped, not parked. | Matches the sweep's 7-day bound; a weeks-old body must not land in a pane. | A 7-day-old text is not offered. |
| R9 | A park that did not reach storage keeps the item queued; the "kept" toast shows only on success. | Never report text as kept when it was not written. | — |
| R10 | Loading the queue drops malformed elements; each park in the load loop is guarded on its own. | One bad element must not cost the rest. | — |
| R11 | Besides the plan's static test, the localization editor gets a two-person behavioural E2E on a stubbed module. | A static check cannot see a draft offered to the wrong person. | One more spec. |
| R12 | At unit open, after learning who the page is for, both editors ask again who is signed in now; someone else or nobody → reload and open nothing. | A tab left open must not offer one person's text to the next. | One extra request per unit open. |
| R12b | On a back-forward-cache restore (`pageshow` with `persisted`), the page asks again; a change of person → reload. Unit-tested, and checked by hand in Chrome on 2026-12-12 (§ 5). The E2E suite's browser cannot produce such a restore: Playwright starts it with `--disable-back-forward-cache`, and the headless shell does not support it. | The most likely shared-computer route never reaches a unit open. | One request per restore. |
| R12c | If that question cannot be answered, the unit **does not open**: the existing load-failure path and alert (`Villa við að hlaða einingu: Tenging rofnaði`, existing strings). Replaces R12's first answer, which opened without a restore and was measured to lose drafts three ways. | Fail closed; nothing restored, written or deleted. | During a sign-in-check-only outage a unit cannot be opened until it answers. |
| R13 | IA-10: clicking a row's text opens nothing, as before (pinned, with the Breyta button as control); the Tab order is pinned as measured. No click-to-edit. | The plan assumed a click that never existed. | None; it can be added later. |
| R14 | A failed save is never queued under a person who is not signed in now: the queue asks first; someone else or nobody → the save is not queued, the pane keeps the text and the existing alert shows; an unknown answer queues as before. | Otherwise a stale tab's server error queued one person's text under another, and the owner's page later sent it as theirs. | One extra request per failed save. Its ask also opens a window in which an older failed save can be queued after a newer one for the same key succeeded; verified harmful only on the Pass 2 page (outside the freeze) and left for a follow-up. |

## 3. Other decisions

- **Ctrl+Enter after a click elsewhere (IA-10):** while a Ctrl+Enter save is in flight, clicking another row's
  (now focusable) text keeps the focus there, so the next row's box does not open. Accepted: it is what the
  save-and-next guard's own comment asks for.
- **PRE-LOC-1 (localization editor, pre-existing):** a conflict reload stops the draft timer and saves the
  draft before emptying pending changes, so a timer tick can no longer delete the draft the confirm promised to
  keep. Fixed in this branch's final wave.
- **Two copies of the change-of-person check** (one per editor) are kept until after the B1 study; merging
  them is a behaviour-neutral refactor of frozen code.

## 4. Review labels cited in code

The build's reviews named their findings with short labels. The review files themselves lived in a git-ignored
workspace and are not kept.
- **In source comments**, six labels appear:
  - **PRE-LOC-1:** on a conflict reload, the localization editor's draft timer deleted the draft the confirm had
    promised to keep. This was older than the branch.
  - **LOSS-F2:** text typed in the localization editor while a reload waited for the sign-in answer was wiped.
  - **W4:** a storage that throws during tabGuard's load-time sweep left the page without `window.tabGuard`.
  - **W5:** a sign-in answer with no usable user id became the shared scope `'undefined'`.
  - **INT-2:** the stale-tab route that R14 closes.
  - **D11:** the question behind the fourth approved string (§ 5).
- **In test names and comments**, the other labels (`SQ-F*`, `CAP-F*`, `MUT-F*`, `LOSS-F*`, `WRONG-F*`, `NF-*`, `TV-*`,
  `T3-*`, `M1-*`, `W6`, `N1`, `F4`) are provenance only. Each test's name and assertions state the behaviour it pins.

## 5. [USER]'s answers (2026-12-12, in session)

Given in chat on the morning after the build, on six of the questions the build left for [USER]. Not answered
then: the live-pane limit, the check of the Back button in a real browser, the Pass 2 autosave, the Pass 2
conflict confirm's wording, where §C288's fix lands, and the rulings that IA-8, IA-10 on the other pages and IA-11
wait for.

- **A fourth approved string:** `Reyni að vista 1 óvistaða breytingu...` (the accusative singular) when the
  load-time retry toast reports exactly one queued save; every other count keeps `Reyni að vista N óvistaðar
  breytingar...`. Like the "tilraun" ruling, it covers N = 1 only, not 21, 31, …. Code and tests cite it as `D11`,
  the label of the question put to [USER]; it has nothing to do with the glossary test that is also called D11.
- **R12c stays as built,** with the existing alert `Villa við að hlaða einingu: Tenging rofnaði`. **B1 accepts new
  causes for existing dialogs:** R12c's alert, and the existing save-failed alert now also shown for a save that is
  not queued (R7, R14), are not new dialogs.
- **IA-10's two Tab stops per row stay,** although keyboard-only traversal now counts more key acts in B1's ticks.
- **R14's could-not-ask arm stays as ruled:** when the sign-in check cannot answer, the failed save is queued as
  before. An automated security review flagged that arm; it is a known limit of the PR.
- **R14's ordering window on the Pass 2 page is fixed after the merge,** by a per-segment "save in flight" guard on
  that page's save. The alternative, a per-key sequence in `saveRetry.js` before the merge, was not chosen.
- **Landing:** push the branch and open a PR against `main`, rebasing the register commits onto whichever of #980
  and #984 has merged. Neither had when this was written (`main` was at `7aa5eb219`), so nothing was rebased.

**Later the same day:** [USER] checked the Back button in Chrome (R12b) and it passed: the first person's page came
back from memory, asked who was signed in, and reloaded for the second person. [USER] then accepted the live-pane
limit as the PR describes it, and ordered the merge once the PR's checks are green.
