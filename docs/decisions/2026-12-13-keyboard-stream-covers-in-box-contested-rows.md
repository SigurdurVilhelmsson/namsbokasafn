# Decision: Keep T4-c7: the in-box Ctrl/Cmd+Shift+Enter may confirm contested rows, recorded as keyboard-stream

- **Date:** 2026-12-13
- **Status:** Accepted
- **Context owners:** [USER] (project lead; ruled in person on 2026-12-13) + the editor build of design 1
  ("Pass 1 rows, box and keys"), whose build controller made ruling T4-c7
- **Supersedes:** none. No decision record defined the acceptance origin. For the in-box key only, this record
  narrows one sentence of a design record: "Contested rows require a deliberate click"
  (`docs/superpowers/specs/2026-07-20-mta-r3-accept-eligibility-design.md:86-87 @ fd02d91d3`). The stream keeps
  that rule.
- **Related:**
  - `docs/superpowers/specs/2026-11-03-served-version-and-event-log-design.md` (FROZEN; defines `acceptOrigin` at
    lines 714-715, 788-790, 843, 919 and 1272 @ fd02d91d3)
  - `docs/research/b1-measurement-protocol.md` (DRAFT; P7's acceptance-origin bullet, the P15 introduction and P15
    item 23)
  - `docs/superpowers/specs/2026-12-13-pass1-rows-box-keys-design.md` (design 1's spec: card IR-04 and §4; read
    @ 25bb376f4, which is not in the history of the commit that adds this record)
  - `docs/superpowers/plans/2026-12-13-pass1-rows-box-keys.md` (design 1's plan: Global Constraints, R9, R10)
  - `docs/superpowers/specs/2026-07-20-mta-r3-accept-eligibility-design.md` (the stream's contested-row exclusion)
  - `docs/plans/2026-07-21-post-item17-followup-campaign.md` (the register; it keeps the date the change reaches
    editors)

> **FROZEN EVIDENCE — banner-dated 2026-12-13.** This record is *evidence*, never status.
> It describes what was decided on that date and why. **If it disagrees with the active
> register in `docs/plans/`, the register wins** — this file is dated, the register is live.
> Do not sync it, do not update it, do not edit it. Supersede it instead.

## Question

Design 1 (card IR-04) makes Ctrl/Cmd+Shift+Enter, pressed with the focus inside a row's open edit box, confirm that
row. May it confirm the row when the row is contested, or has any other edit history? If it may, which acceptance
origin does the research event record?

In this record, "contested" means a row whose latest edit is rejected or superseded. That is the sense of the
on-screen hint (`server/public/js/segment-editor.js:2983-2988 @ d966748d0`). The code also says "rejected or
withdrawn" for the same idea (`:3084-3093 @ d966748d0`).

At stake:

- Before design 1, the client sent `keyboard-stream` only for a row that the page's copy of the unit showed with no
  edit row at the press, wherever the focus was.
- MTA-R3 kept contested rows out of the keyboard flow on purpose, against blind attestation.
- The B1 protocol defines `keyboard-stream` as a recorded value (P7, item 23); it does not yet say how an analysis
  uses it. If the rows the value covers change, events on the two sides of the change mean different things. An
  event places itself on one side of the change only through what the server records: its times (`server_time_ms`,
  `client_action_time_ms`) and the server's commit (`server_commit`). Nothing records the version of the page's
  script that sent the press (`server/lib/researchSchema.js:43-44, 62-64`; `server/services/researchLog.js:327-329`;
  `server/public/js/segment-save-state.js:171-179 @ b1840d339`).

## Decision

[USER] ruled in person on 2026-12-13: **"Keep T4-c7: the in-box key may confirm contested rows as
keyboard-stream."** [USER] repeated it in the request for this record: "Keep T4-c7: the in-box Ctrl/Cmd+Shift+Enter
may confirm contested rows, recorded as keyboard-stream ([USER] ruling 2026-12-13); point the B1 protocol's
[PROPOSED] acceptance-origin line at it".

T4-c7 is the build controller's ruling that this behaviour of design 1's code is intended. What the ruling keeps, as
built:

- With the focus inside a row's open box, the key confirms that row whenever the row draws its green confirm button
  and holds no unsaved text and no new note or category. This holds whatever the row's history, contested rows
  included. It records `acceptOrigin` `'keyboard-stream'`.
- There is no third origin value. The values stay `single` and `keyboard-stream`.
- The stream (the focus outside any open box) keeps its rule: it confirms only a row with no edit row in the page's
  copy of the unit at the press.

## Reasoning

### What `keyboard-stream` covered before the change, and what it covers after

**Before (`main` at d966748d0):**

- The client set `keyboard-stream` in one place: `acceptAtCursor`, on the keyboard cursor row
  (`server/public/js/segment-editor.js:3246 @ d966748d0`). The green button sent `single` (`:2991`;
  `server/public/js/editor-actions.js:46-49 @ d966748d0`). `buildAcceptBody` lets only those two values out
  (`server/public/js/segment-save-state.js:175 @ d966748d0`).
- `acceptAtCursor` confirmed the cursor row only if `isKeyboardAcceptTarget` passed: no edit row of any status in
  the page's `moduleData`, no active acceptance, and accept-eligible (`segment-editor.js:3095-3112, 3242-3262 @
  d966748d0`). Otherwise it moved the cursor to the first stream target or, if none was left, showed a toast. It
  confirmed nothing. An e2e test pins that the cursor skips a
  rejected row (`server/e2e/acceptance.spec.js:117-133 @ d966748d0`).
- With the focus inside an open box, the key still fired, on the cursor row, which was not necessarily the box's
  row. That branch never read the focus (`segment-editor.js:5796-5804 @ d966748d0`). The deliberate in-box route
  took two keys. Ctrl+Enter on an unchanged pane put the cursor on that row, but only if it was a stream target
  (`:4268-4283 @ d966748d0`). Ctrl+Shift+Enter then confirmed it.
- The row at the cursor is not always the highlighted row. `acceptSegmentAndAdvance` moves the cursor to the next
  row before it sends the confirmation (`segment-editor.js:3231-3234 @ d966748d0`). The highlight follows it when
  the answer is a success or a 409 (`:3213` and the 409 branch below it), or when that row is redrawn
  (`renderSegmentRow`, `:2723-2725`). Any other refusal only alerts, and a retryable failure is queued and repaints
  nothing. So while an answer is awaited, and after any other answer, the row at the cursor can be a row that is
  not highlighted, and a press confirms it. Design 1 did not change this (`:3269-3277, 3251-3261, 2755-2757 @
  07abc7ad1`).
- So, on a page with current data, a `keyboard-stream` acceptance never covered a row with edit history or a head
  editor's rejection. Only the button (`single`) could confirm those.

**After (behaviour at b1840d339).** The fix wave that followed, b1840d339..07abc7ad1, changed no line of either
branch below. Its one code change to this key is a separate block that ignores the key while a dialog is open
(`segment-editor.js:5997-6008 @ 07abc7ad1`, from f32d7e5b2); it also rewrote `isKeyboardAcceptTarget`'s docblock. `acceptAtCursor` has two branches.

- **In-box branch** (`segment-editor.js:3280-3302 @ b1840d339`). If the focus is inside `.edit-panel.active`, the
  branch takes that box's row. It returns silently if the row draws no `.btn-accept[data-mode="single"]`. It shows
  R7's toast if the row holds unsaved text, and R8's alert if the pane holds a new note or category. Otherwise it
  calls `acceptSegmentAndAdvance(segmentId, 'keyboard-stream')`. It never tests the box's row with
  `isKeyboardAcceptTarget` (the advance that follows applies that test only to later rows, `:3143-3150,
  3263-3271`), and it never looks at the row's edit history.
- **Which rows draw the button.** The button is drawn when the row has no active acceptance and `acceptBlockReason`
  is null (`segment-editor.js:2991-3019`; `server/public/js/accept-eligibility.js:41-71 @ b1840d339`). Null covers
  every row with a translation and no edits. It also covers every row with edit history in which no edit is pending, approved and not
  yet applied, in discussion, or approved and applied with the current text. Rows with edit history that pass
  include:
  - rows whose latest edit is rejected or superseded, which also draw the contested hint (`:3011-3016`; the hint
    reads the latest edit only);
  - rows whose only edits are approved and applied but whose text is no longer the current text.

  Apart from an active acceptance, only an in-flight edit, an open discussion, human content or a missing
  translation blocks the button.
- **A box can be open on a contested row** (`segmentEditAllowed`, `segment-editor.js:2375-2387, 2969-2977 @
  b1840d339`). An e2e test opens the box of a row carrying the reader's own rejected edit, presses the key, and
  expects one POST with `acceptOrigin` `'keyboard-stream'`
  (`server/e2e/confirm-row-you-are-in.spec.js:83-105, 475-491 @ b1840d339`). The test plants the edit through a
  mocked GET, so it proves what the client sends. It does not prove what the server stores.
- **Stream branch** (`segment-editor.js:3303-3327 @ b1840d339`). With the focus outside any open box, it confirms
  the row at the cursor only if that row passes `isKeyboardAcceptTarget`, as before, and now also only if the
  filters show it, it holds no unsaved text, and its open pane holds no new note or category (`streamRowShown`,
  `segment-editor.js:4281-4285 @ b1840d339`; R10).

**Protocol text.** P7 and P15 item 23 of the B1 protocol describe both cases. Their first wording (fd02d91d3, revised
at 07abc7ad1, which replaced "no box open" with the focus outside any open box and added the tick sentence) had
sentences the code contradicts. Three bear on which rows the value covers, and the commit that adds this record corrects them:

- that before design 1 the value covered only presses with the focus outside an open box;
- that the stream confirms the highlighted row;
- that a row which carried an edit when the page served the unit can be attributed to the box (see § What the
  recorded data can and cannot separate).

The same commit narrows two more: "whatever its history" (the key confirms nothing on a row whose button is not
drawn, or is greyed over unsaved text or a new note), and "nothing else a tick records depends on a box or on the
focus" (a tick's same-segment flag is computed from the same context, `activity-ticks.js:515, 529-534`).

### "No edit history" was only ever a claim made on the client

- **The server never ties the origin to the row's state.** The accept route's write path does not read
  `acceptOrigin`. Its comment: "acceptOrigin is the research event's (PR3); nothing here reads it"
  (`server/routes/segment-editor.js:1309-1341`, comment `1324-1325 @ d966748d0`). The route passes the request to
  `emitAccept`. That function copies the value into the research event only when it is one of the two values
  (`server/routes/segment-editor.js:1376`; `server/services/researchEmission.js:64-65, 548 @ d966748d0`).
  `acceptSegment` refuses a book that is never minted (BOOK_NOT_MINTED). Otherwise it refuses only
  SEGMENT_NOT_FOUND, NO_TRANSLATION, STALE_CONTENT, EDIT_EXISTS, DISCUSS_OPEN and HUMAN_CONTENT. A rejected or
  superseded edit is not a refusal (`server/services/acceptanceService.js:70-162 @ d966748d0`). So a POST labelled
  `keyboard-stream` on a contested row is accepted. Its research event, where one is written, records
  `keyboard-stream`, whether the POST is sent directly or from a stale page. How often a stale page produced one
  before the change is not established.
- **The client's test reads the page's copy, not the database.** That copy changes only on a unit load, or for the
  ids an action's answer covers (`server/public/js/unit-rows.js:44-61 @ b1840d339`). No timer reloads the unit or
  changes its edit rows. The only `setInterval` sites are the draft and job-poll timers (`segment-editor.js:242,
  1253, 5031, 5369 @ b1840d339`), and neither job poll reloads the unit when its job ends (`:5047-5051,
  5378-5382`). The one `setTimeout` that redraws rows (`schedulePanelRefresh`, `:4378-4390`) redraws them from term
  and repetition data only.
- **A row can become a stream target again.** A withdrawn pending edit is deleted
  (`server/services/segmentEditorService.js:121-134, 457-475 @ d966748d0`). A revoked acceptance becomes
  `superseded` and is no longer returned (`acceptanceService.js:267-274, 309-310 @ d966748d0`).
- **Neither the event-log spec nor its plan handoff gave the value the "no edit history" scope.** The event-log
  spec defines the origin by input method and call site: click or keyboard. The handoff only lists `acceptOrigin`
  among the client fields PR1 ships. Neither says which rows the keyboard stream may confirm
  (`docs/superpowers/specs/2026-11-03-served-version-and-event-log-design.md:788-790, 919, 1272 @ d966748d0`;
  `docs/plans/2026-11-03-g11-g12-implementation-plan-handoff.md:104-105 @ d966748d0`). The MTA-R3 design does
  scope the stream's rows (`docs/superpowers/specs/2026-07-20-mta-r3-accept-eligibility-design.md:82-88 @
  fd02d91d3`), but it says nothing about the origin value. Only the code linked the two: `acceptAtCursor` sent
  `keyboard-stream` and applied `isKeyboardAcceptTarget`, and an e2e test pins the skip. Spec line 1272 names
  `acceptAtCursor` as the source of `keyboard-stream`. The in-box branch sits inside `acceptAtCursor`, so that line
  stays literally true. (That spec's own `path:line` citations of the code refer to 3a1db909.)

So the change widens a meaning that the value got from the code, not from the event-log spec or its handoff. It
does not contradict the field's written definition.

### Why the existing value, and not a new one

These are the reasons on record from design 1 and its build:

- **The approved spec and the plan forbid a new value.** Design 1's spec, which [USER] approved, says "**Nothing new
  is recorded, and no recorded field changes.**" (`docs/superpowers/specs/2026-12-13-pass1-rows-box-keys-design.md:80
  @ 25bb376f4`). The plan's Global Constraints say "No request body, no research key and no recorded field changes,
  and `acceptOrigin` takes only values it takes today" (`docs/superpowers/plans/2026-12-13-pass1-rows-box-keys.md:26
  @ b1840d339`).
- **R9 and the protocol both name the existing value.** R9's step 4 confirms "with `acceptOrigin`
  `'keyboard-stream'`" (`plan:59 @ b1840d339`). Protocol item 23 says T4-c7 "keeps the two values the event log
  already had instead of adding a third" (`b1-measurement-protocol.md:436 @ fd02d91d3`).
- **A third value cannot be added on one side alone.**
  - `buildAcceptBody` turns any value other than `keyboard-stream` into `single`
    (`segment-save-state.js:171-179 @ b1840d339`).
  - The server keeps `ACCEPT_ORIGINS = Object.freeze(['single', 'keyboard-stream'])`, and `readAcceptOrigin` maps
    anything else to null without refusing (`server/services/researchEmission.js:27, 63-65 @ d966748d0`).
  - The frozen event-log spec lists the two values (`:919 @ fd02d91d3`).

  So a new value needs the client, the server and the spec to change together. A change on one side only would
  record in-box presses as `single` or as null.

### Why the box's row, whatever its history

- **IR-04 is "the row you are in".** The card says "Ctrl+Shift+Enter acts on the row you are in" and "In an open
  box with unchanged text, it confirms that row" (`pass1-rows-box-keys-design.md:47-49 @ 25bb376f4`). R9's reason:
  "Falling through would confirm a row out of sight, which is what IR-04 removes" (`plan:59 @ b1840d339`).
- **R9 ties the in-box key to the green button.** That button is offered on contested rows by MTA-R3's own design
  of accept-eligibility. So R9 reached contested rows by implication. Neither R9 nor IR-04 names them.
- **The stream's rule rests on a rhythm.** MTA-R3's concern is the keyboard stream as "a motor rhythm — read,
  press, read, press" (`segment-editor.js:3095-3112 @ d966748d0`). After the change, the code allows one in-box
  confirmation per opened box:
  - after an accept, the row is redrawn and its pane closes, and the cursor moves to the next stream target
    (`segment-editor.js:3263-3271, 4232-4245, 4327-4361 @ b1840d339`);
  - so a following press made with the focus outside any open box is a stream press, and the stream still skips
    contested rows;
  - per the plan (R10, `plan:60 @ b1840d339`), a held key is stopped by its own `e.repeat` block.

  This describes what the code does. It is not a reason [USER] gave. Two things are not established: where the
  focus goes after the redraw when another row's pane is also open, and whether the open box shows the row's
  history.

### How the ruling was reached

The build ledger is untracked and is not in the repository, so this record quotes it directly. None of its
quotations below could be checked against any commit. Where a tracked source carries the same fact, it is cited
beside the quotation.

- [USER] approved design 1's spec (`pass1-rows-box-keys-design.md:3-7 @ 25bb376f4`). The spec never uses the
  words `acceptOrigin` or "contested".
- The build's ledger records that [USER] accepted R6, R7 and R9–R14. That entry comes before R9 was amended at
  dd24f68d1. R9 as first written read: "There, the key confirms that row only if the row shows an enabled single
  green button, with `acceptOrigin` `'keyboard-stream'`" (`plan:58 @ 12447b333`). Whether the amended R9 was put to
  [USER] is not established.
- The build controller's ruling, quoted in part from the build's ledger (its last sentence, on a docblock, is left
  out): "Ruling (T4-c7, Minor 1): the in-box key confirming a contested row with acceptOrigin 'keyboard-stream' is
  intended (R9 step 4: the box's row whenever it offers a green button; [USER] accepted R9 and the reused origin
  value). It changes what 'keyboard-stream' implies in the research data (no longer "a virgin row"): tell [USER]
  in the final report." The clause "[USER] accepted R9 and the reused origin value" is the controller's inference.
  It is not a recorded ruling on contested rows.
- The build's final review (item I2) found that nothing in the repository recorded the widened meaning
  (fd02d91d3's commit message: "Final review I2. … Nothing in the repository said so."). The controller ruled to record
  it in the DRAFT protocol under `[PROPOSED]`, and to write no decision record until [USER] ruled.
- [USER] ruled in person while that fix wave ran, in the words quoted under § Decision, and asked for this record
  and for the protocol's `[PROPOSED]` line to point at it. So the protocol text committed at fd02d91d3 already
  records the ruling. The ruling's tracked echoes are fd02d91d3's commit message and
  protocol lines 410 and 436 at fd02d91d3.
- The ruling states no reasons beyond its own words. The reasons in this record are the ones on record from the
  design and the build, plus what the code shows.

### What the recorded data can and cannot separate

**Where the origin lives:**

- The origin is stored in one place only: the `detail_json` of the `mt-accept` event in `research.db`'s
  `research_events` (`researchEmission.js:528-553`; `server/lib/researchSchema.js:37-65 @ b1840d339`). The event
  joins to the acceptance through `editing_kind = 'segment_acceptance'` and `editing_id`.
- `sessions.db` holds no origin. `segment_acceptances` has no origin column
  (`server/migrations/043-segment-acceptances.js:20-34 @ b1840d339`), by design: "How an editor worked … goes only
  into research events" (event-log spec `:788-790 @ d966748d0`). The route's `segment_accepted` activity entry
  carries no origin either (`server/routes/segment-editor.js:1349-1359 @ b1840d339`).
- An event is written only for a consenting actor in a study book (`server/services/researchLog.js:194-206 @
  b1840d339`). None is written for an `alreadyAccepted` result, and a failed write counts as a loss
  (`researchEmission.js:529`; `researchLog.js:97-123, 194-213 @ d966748d0`).
- No recorded field says whether the press was made in a box:
  - the request body carries no focus field (`segment-save-state.js:171-179`; `segment-editor.js:3219-3239 @
    b1840d339`);
  - there is no event for opening an edit pane (`server/lib/researchVocabulary.js:6-29 @ b1840d339`);
  - a tick's context names an open pane's segment (the one holding the focus, else the first) or, with no pane
    open, the highlighted row, without saying which (`segment-editor.js:816-831 @ b1840d339`), and `research_ticks` has no pane field (`researchSchema.js:125-141 @
    b1840d339`);
  - both branches send the same request: each ends in `acceptSegmentAndAdvance(segmentId, 'keyboard-stream')`
    (`segment-editor.js:3300, 3305 @ b1840d339`). They can leave different states behind (which panes stay open), and
    later ticks follow that state, but no field names the branch.
- The `mt-accept` event has no field saying whether the row had edit history or was contested.

**Three statements, as established:**

1. **Row with no edit row in the page's copy:** no recorded field says whether an in-box press or a stream press
   confirmed it. An inference from recorded times, tick contexts or sequences of accepts is not established.
2. **Contested row:** whether a `keyboard-stream` acceptance of a row contested at acceptance time can be identified
   as in-box is **not established**. A stream press can record `keyboard-stream` on a row the database shows as
   contested. This happens when the page's copy predates the contesting edit
   (`acceptanceService.js:90-162`; `segment-editor.js:3134-3140 @ b1840d339`). So "contested in the database at
   acceptance ⇒ in-box" does not follow from the code.
3. **The only sound rule** is this: if the page's copy of the unit held an edit row for that segment at the press,
   the press was in-box. Nothing a research figure may read records that copy or when it was taken.
   - `module_openings.opened_at_ms` in `sessions.db` holds the time of a study unit's first opening only
     (`server/services/moduleOpenings.js:4-9 @ 07abc7ad1`), and the protocol's P3 bars a research figure from reading
     it (`b1-measurement-protocol.md:125-126 @ 07abc7ad1`).
   - `served_text_versions` has no serve time (`server/migrations/053-served-text-versions.js:61-77 @ b1840d339`).
   - The `module-opened` event is written only at a study unit's first opening
     (`server/routes/segment-editor.js:467-497 @ b1840d339`). It carries no session id: the event takes its session
     id from the request body, and the unit GET sends none (`server/services/researchEmission.js:284-287, 295-303,
     999-1004`; `segment-editor.js:897-899 @ b1840d339`).
   - `research_sessions.issued_ms` bounds the first load only (`segment-editor.js:783-794, 897, 922`;
     `researchSchema.js:111-118 @ b1840d339`).
   - Edit history in `sessions.db` loses information. Status is rewritten in place, a pending row can be deleted,
     and a re-save rewrites `created_at` (`server/migrations/039-segment-edit-exit-path.js:61-85`;
     `segmentEditorService.js:121-135, 199-219, 457-476, 705-733 @ b1840d339`).
   - Research events record the transitions only under each actor's own consent. A rejection's actor is the
     reviewer (`researchEmission.js:725-750 @ b1840d339`).

   What is missing is a record of when the page last loaded the unit, and of which edit rows that load held for the
   segment.

**Why the anchor is the press, not the serve.** The protocol's first wording (fd02d91d3) anchored the attribution on
"a row that carried an edit when the page served the unit". The page's copy changes without a new serve. For
example, a reader withdraws their own pending edit: the server deletes the row, the save's answer covers the
segment, and `applyUnitPayload` deletes `moduleData.edits[S]` (`segment-editor.js:3627-3645, 3789`;
`unit-rows.js:56-61 @ b1840d339`). The row carried an edit when the unit was served, yet it is a stream target
again. The rule the code supports is statement 3.

### What was checked, and what was not

- **How it was read.** Everything was read with `git show` and `git grep -a` at d966748d0, b1840d339, fd02d91d3,
  07abc7ad1, 25bb376f4, 12447b333 and dd24f68d1, plus the build's untracked ledger on disk. The code changes of the
  fix wave were read as a diff, b1840d339..07abc7ad1.
- **Re-read for this record:**
  - the in-box branch, the stream branch, `acceptSegmentAndAdvance` and `buildAcceptBody`;
  - P7's acceptance-origin bullet, the P15 introduction and item 23;
  - the MTA-R3 exclusion and event-log spec lines 788-790 and 919 at fd02d91d3;
  - plan lines 26, 59 and 60 at b1840d339, plan line 58 at 12447b333, and spec lines 47-49, 80 and 83 at
    25bb376f4.
- **Not touched.** No database was opened, no sqlite was run, and no server or browser was used. No research data
  was consulted, so nothing here says whether any such event exists.
- **Not read:** the full `saveEdit` path beyond `segment-editor.js:3624-3645` and `3789 @ b1840d339`, the other `applyUnit` callers, and
  the route handlers that call `emitReview`, `emitDelete` and the withdraw emitter. The emitter bodies were read.
- **Not established:**
  - how often a stale page produced a `keyboard-stream` acceptance on a contested row;
  - whether the amended R9 was put to [USER];
  - where the focus goes after an in-box accept when another row's pane is also open;
  - whether the open box shows the row's history.

## Consequences

- **What `keyboard-stream` covers.** From the date this change reaches editors, it covers two cases:
  - stream presses: the focus outside any open box, on the row at the cursor, which has no edit row in the page's
    copy at the press. The row at the cursor is the highlighted row except while an answer is awaited, and after
    an answer other than a success or a 409;
  - in-box presses: the focus inside a row's open box, on that row, whenever it draws its green confirm button and
    holds no unsaved text and no new note or category, whatever its history, contested rows included.

  Before that date, it covered a press wherever the focus was, an open box included, always on the row at the
  cursor, and only on a row with no edit row in the page's copy at the press.
- **What changes for the analysis.** Before that date, `keyboard-stream` means "a row the page showed with no edit
  row at the press". After it, it no longer means that. An analysis that relies on that reading must split at the
  date. How the analysis uses the value is for the protocol to fix, and its values are still [USER]'s to rule. The
  protocol (item 23) keeps the date in the register. This record does not hold it.
- **No split within the later data.** After the change, no recorded field gives the in-box share of
  `keyboard-stream` acceptances on rows the page's copy showed with no edit row. For rows with edit history,
  contested or not, whether the recorded data can give it is not established.
- **`single` keeps its meaning:** the row's green button, clicked or pressed while it has the focus.
- **What it forecloses.** For acceptances recorded under this change, no recorded field tells in-box and stream
  presses apart on rows the page's copy showed with no edit row. For rows with edit history, whether the recorded
  data can tell them apart is not established.
- **Cost of reversing the ruling.** Making the in-box key apply the stream's rule would add a second change date
  to split at. An event places itself in a period only through its times and the server's commit it carries, not
  the version of the page's script that sent the press.
- **Cost of separating the two cases later.** Either way it would separate only events written after it, and would
  not repair earlier ones. Both ways change what design 1's spec and plan say is recorded.
  - A third origin value would need three things changed together: the client normaliser, the server's
    `ACCEPT_ORIGINS`, and the frozen event-log vocabulary.
  - A separate field for the box would leave the normaliser and `ACCEPT_ORIGINS` alone, but it would add a
    recorded field.
- **The design records.** The MTA-R3 design record's "Contested rows require a deliberate click" no longer holds for
  the in-box key, and still holds for the stream. That record is not edited. The event-log spec's definitions stay
  literally true. The code's own docblock states that both cases are recorded as `'keyboard-stream'`
  (`segment-editor.js:3127-3139 @ 07abc7ad1`).
- **Inbound citations.** The B1 protocol's acceptance-origin bullet (P7), the P15 introduction and P15 item 23 cite
  this record.
- **A tension, reported and not resolved.** The protocol defines `[PROPOSED]` as "a value no source fixes"
  (`b1-measurement-protocol.md:10`), and its Sources paragraph says that where two sources disagree, the later
  decision record governs. Item 23 keeps the `[PROPOSED]` marker while citing this record. The code treats
  `[PROPOSED]` as an open marker, and a FROZEN protocol that contains one fails its test
  (`server/lib/b1Protocol.js:36`; `server/__tests__/b1Protocol.test.js:133-136 @ 07abc7ad1`). Whether item 23 keeps
  the marker until the freeze is for the protocol to settle.
- **Follow-up.** The date the change reaches editors, and any work this record implies, belong to the register
  (`docs/plans/2026-07-21-post-item17-followup-campaign.md`). They are not restated here.

## Alternatives considered

1. **The in-box key applies the stream's rule** (it refuses every row with an edit row, contested rows included).
   A row with edit history then needs a click on its button.
   - For it: the value would keep its pre-change row set (no edit row in the page's copy at the press), so this
     change would need no split in the data.
   - Not chosen: [USER] ruled to keep T4-c7. The on-record argument against it is IR-04's "acts on the row you are
     in", together with R9 tying the in-box key to the green button, which contested rows draw.
   - A possible extra cost, inferred here and not on record: refusing a row that visibly offers its button would
     need new wording or a silent refusal. R9 gives no text for that case, and the plan says of the no-button case
     that "No existing text fits".
   - The stream keeps this rule.
2. **A new acceptance-origin value for the in-box key.** This would separate in-box from stream presses for events
   written after it.
   - Not chosen. Design 1's approved spec says "no recorded field changes", and its plan says `acceptOrigin` "takes
     only values it takes today".
   - A third value is collapsed to `single` by `buildAcceptBody` and to null by `readAcceptOrigin`, so it needs the
     client, the server and the frozen event-log vocabulary to change together.
   - Protocol item 23 records T4-c7 as keeping "the two values the event log already had instead of adding a third".
3. **Keep the two values, and record the box in another field** (a body field or a research detail key).
   - This would make statements 1 and 2 above answerable, for later events only.
   - Not chosen: the same plan constraint, "No request body, no research key and no recorded field changes", rules
     it out.
   - The build's record does not show it was weighed. It is listed because it is the change that would make the
     split measurable.
4. **Send `single` from the in-box branch.** This would keep `keyboard-stream` a keyboard-cursor value.
   - Not chosen. `single` is defined as the row's green button (protocol P7). The event-log spec separates "click
     or keyboard acceptance" (`:788 @ d966748d0`) and names `acceptAtCursor` as the source of `keyboard-stream`
     (`:1272`). The in-box branch lives inside `acceptAtCursor`, and R9's step 4 sets `keyboard-stream`.
   - Labelling a shortcut press as the button would combine two input routes that the field records separately.
   - The build's record does not show it was weighed.
