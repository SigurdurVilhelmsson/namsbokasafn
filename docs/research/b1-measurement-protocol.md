# B1 measurement protocol: post-editing extent and active time (G1.5)

Status: DRAFT — not frozen

This file fixes, before any data exists, how the B1 measurements of the chemistry editing study are taken and
analysed. Once frozen it is registered unchanged on OSF, which gives it an independent timestamp and a citable DOI
(design B-2). Until then it is a draft: it steers the builds of the ticks (PR 2) and of the calibration (PR 3), and it
is frozen after the scripted calibration and the stopwatch check pass, before any consented editor's first row (design
B-3 and §6.5).
In this draft, `[RULING NEEDED]` marks a value [USER] has still to rule, and `[PROPOSED]` marks a value no source fixes, which the draft proposes with its reasoning; the freeze replaces every one of them, and this sentence with them.

**Sources.** "The design" is
[`2026-11-28-b1-measurement-protocol-ticks-calibration-design.md`](../superpowers/specs/2026-11-28-b1-measurement-protocol-ticks-calibration-design.md).
"The served-version design" is
[`2026-11-03-served-version-and-event-log-design.md`](../superpowers/specs/2026-11-03-served-version-and-event-log-design.md).
"The development plan" is [the 2026-10-23 development plan](../plans/2026-10-23-skerfur-development-plan.md),
whose §4.1 lists what this protocol fixes and whose §8 holds the SD6 row of open parameters. Where two sources
disagree, the later decision record governs, and this file says which.

**Terms used.**
- **B1, B2, B3:** three of the project's capabilities. B1 measures post-editing (this file); B2 detects terms with lemmas
  and part-of-speech tags; B3 propagates term decisions to every occurrence in its inflected form (the development
  plan, §4.1–§4.3).
- **G1.x:** the items of the development plan's editing gate (§3.1), which must hold before the first unit opens. G1.5
  is this protocol, G1.3 the activity ticks, G1.6 the calibration, G1.7 the study freeze.
- **SD6, D12:** rows of the development plan's decision table (§8). SD6 lists this protocol's open parameters; D12
  sets how deeply alt texts and table summaries are reviewed (decided 2026-10-28).
- **B-1 to B-10:** [USER]'s decisions for the B1 measurement, in the design's §2. **A1:** [USER]'s answer, in the
  served-version design, on what a research figure may read (P3).
- **PR 1, PR 2, PR 3:** the changes that build B1: this draft and its consent gate; the activity ticks; the distance
  library and the calibration.
- **The study freeze** (G1.7) fixes the units, their English and every text layer, by a tag (P2). **The protocol's
  freeze** fixes this file (P14). They are different events.
- **Unit, segment, occurrence:** a unit is one module file; a segment is one translatable piece of it; the occurrence
  tells apart segments that share an id.
- **Owner, head editor, sign-off:** each chapter has one owner, who edits its units. A head editor may edit anywhere
  in the book, and signs off units they do not own.
- **Editor key:** a random value per consenting editor, the only identity research data carries (the served-version
  design, §5.16). **Consent interval:** the span from an editor's consent to its withdrawal.
- **MT:** machine translation. **Tick, session, mode:** see P5.

## P1. Purpose

B1 measures two figures for the chemistry book (the development plan, §4.1, "Contract"; the design, §1):

1. **The extent of change** from the machine translation to the approved final text, at character level and at word
   level, for every unit in the population (P2);
2. **The editors' active post-editing time** per 100 characters, measured systematically from the moment the
   instruments are live.

Both are reported only in aggregate, under the cell rule (P10), and never used to compare editors. **B1 data is never
used to verify, adjust or audit anyone's hours, pay or workload.** A throughput check uses pooled figures or unit
counts (the development plan, §4.1).

**There is no control arm.** Every unit starts from the same kind of text, Fable's edit of the frozen machine
translation (P3). The decision against a control arm was made on 2026-10-28
([record](../decisions/2026-10-28-ai-term-pass-as-editor-suggestions.md)) and kept when the starting text changed on
2026-11-24 ([record](../decisions/2026-11-24-editors-start-from-fable-text.md)). The 2026-10-28 record also decided
against a pre-registration, and the 2026-11-24 record kept that. [USER] later decided to register this protocol on OSF
(the design, B-2, 2026-11-29), which governs as the later decision. What is registered is a measurement method and its
analysis.

The method is fixed before any data exists because a method chosen after seeing the data weakens every claim built on
it, and the results are meant for a final report and for publication.

## P2. Population

A **unit** is one module file (the development plan, "Words used"). The population is fixed by the study freeze: the tag
`freeze-efnafraedi-2e-2026-11-25` (commit `ab8a02302`) and its manifest,
`books/efnafraedi-2e/freeze/freeze-efnafraedi-2e-2026-11-25/freeze.json`, whose sha256 at the tag is
`8e8a28b6927ac0baeff546f19c2dd746a31c71fa9084b6a3bd0cb9bc9655ea89`.

- The manifest lists 170 units: 149 module files (a `moduleId` of `m` followed by digits) and 21 `chapter-metadata`
  units, one per chapter, each holding one segment (the chapter's title).
- **The population is the 134 module files outside chapters 1 and 2:** 120 in chapters 3–21, 1 in chapter 0 (the
  preface) and 13 appendices. This is the contract's 134 (the development plan counts 149 module files, less the 15 of
  chapters 1–2). **The study counts 133 of them, the preface left out:** the editor opens no chapter 0 and no one can
  be assigned it, because G1.13 closes chapter 0 on purpose (its design's §3 and §6.6) ([USER], 2026-12-19, N4).
- **Chapters 1 and 2** (15 units) are captured and reported as their own stratum (P9).
- **The 21 `chapter-metadata` units** are not module files, so they are outside the 134. How they are reported is a
  proposal: `[PROPOSED]` (P15, item 12).

**Segment classes**, under D12 ([record](../decisions/2026-10-28-d12-and-editor-licence-answers.md)):
- **prose;**
- **alt texts**, which get full review and are timed like prose;
- **table summaries**, which get flag-only review (terms, numbers and flags), sit in their own tier and are never
  marked human-verified.

Distance and time are reported by class where the cell rule allows it (P10).

**Complete.** A unit is complete when a head editor who is not its owner has signed it off
([record, 2026-11-28](../decisions/2026-11-28-one-sign-off-per-unit-head-editors-own-terms.md)). Its final text is its
text after that sign-off (P3). Per segment, the end-of-editing export (designed, not yet built) will record
`complete`, `reviewed-but-unapplied` or `unreviewed` (the served-version design, §5.19).

**The pilot.** Pilot units are in the population. The pilot reads instrument health only (loss, coverage and
calibration), and no figure is reported from the pilot alone (the development plan, §4.1).

## P3. Text layers and data

Three layers are compared (the design, §6.2 P3):

- **Pure:** the output of the Málstaður machine-translation API, as received (`02-mt-output`), frozen by the manifest.
  Hand repairs made before the 2026-11-05 ruling (commits marked `HAND REPAIR`) and re-requests through the API are
  documented steps, reported separately.
- **Served:** an AI revision of the frozen machine translation by the language model `claude-fable-5-2` ("Fable"),
  which is the text editors start from ([record, 2026-11-24](../decisions/2026-11-24-editors-start-from-fable-text.md)).
  Where Fable left a segment unchanged, the served text is the machine translation. The layer is kept apart from the
  others (`02-mt-fable`), with its prompt committed (`experiments/fable-editor-trial/prompt-v1.md`) and, for each
  module, a record of the model, the run ids, the prompt's sha256 and the per-segment changes. The manifest's `fable`
  layer fixes it. This supersedes the development plan's §4.1 note that every unit starts from pure MT.
- **Final:** the text after the head editor's sign-off, as it stands in `03-faithful-translation` at an end-of-editing
  tag, named when it is cut. An end-of-editing export, designed but not yet built, will record each segment's hash and
  state (the served-version design, §5.19(b)).

**What a research figure may read** (the served-version design, §5.22, as [USER] read it in answer A1):
- the research database, `research.db`;
- `served_text_versions`, joined by value (`version_key` or the hashes), never ordered or compared by its integer ids,
  whose order follows serve order and so acts as a clock;
- `module_opening_inflight`, the opening snapshot;
- a per-module yes/no, *opened after the first switch-on*, which an admin script derives and writes into
  `research-exports/`, never the times themselves;
- `research_capture_losses`, as counts per consent interval, never joined to an editing row;
- committed repository files: pure MT, the change logs, the freeze manifest and the end-of-editing text.

A research figure never reads an editing record: `segment_edits`, `segment_acceptances`, the opening times in
`module_openings`, the switch times in `book_switch_events`, the suggestion view's editing rows, `research_consent`,
`activity_log`, `analytics_events` or the request log. The end-of-editing export and the contract figure are not
research figures.

**Who reads the data.** No Claude Code session reads the research database, a named editing row or a log that names
an editor. Analysis code is written and tested on synthetic data, and [USER] runs it on real data.

## P4. Distance

**Normalisation** (the design, §8.1). Each text passes through, in order:
1. **the editor view:** the same normalisation as machine-translation acceptance (`editorViewOf` in
   `tools/lib/mt-normalize.cjs`, which MT acceptance calls too);
2. **Unicode NFC;**
3. **trim:** whitespace is removed at both ends of the text and kept everywhere else (the editor view already joins
   hard wraps);
4. **markers:** each bracket marker type is classified by the table below, and a marker of a type the table lacks
   stops the analysis. The table is a proposal: `[PROPOSED]` (P15, item 10);
5. **characters:** Unicode code points, so þ, ð, æ and a composed á count as one each; each one-token marker is one
   element, its own text (for example `[[MATH:3]]`), so two different markers differ by one substitution;
6. **words:** maximal runs of letters, digits and combining marks, with internal hyphens and apostrophes, plus each
   one-token marker. Punctuation is not a word.

**The marker table** (P15, item 10; `[PROPOSED]`). The block below is the code's table, `MARKER_CLASSES` in
`server/lib/b1Distance.js`, and a test asserts that the two agree. The classes:
- `keep`: the inner text stays, normalised in turn, and an attribute after the last top-level `|` (a class, an id, a
  url, a target) is dropped. `xref` and `docref` without a text part (`[[xref:id]]`) are one token, keyed on the whole
  marker, so a changed target is one substitution;
- `token`: the whole marker is one element;
- `literal`: the character the marker stands for, `[[lb:]]` for `[` and `[[rb:]]` for `]`.

No type is dropped outright. An unclosed `[[`, a stray `]]`, a `keep` marker with no body (`[[i]]`) and a `literal`
marker in any form but the empty-body escape (`[[lb]]`, `[[lb:xyz]]`) stay literal text and are counted as malformed.

```b1-marker-classes
{
  "MATH": "token",
  "MEDIA": "token",
  "TABLE": "token",
  "BR": "token",
  "SPACE": "token",
  "lb": "literal",
  "rb": "literal",
  "sub": "keep",
  "sup": "keep",
  "xref": "keep",
  "link": "keep",
  "term": "keep",
  "docref": "keep",
  "fn": "keep",
  "span": "keep",
  "i": "keep",
  "b": "keep",
  "em": "keep",
  "u": "keep",
  "sc": "keep"
}
```

**Edit distance** (the design, §8.2) is the Levenshtein distance over those tokens, at character level and at word
level. It is computed by two independent implementations, Wagner–Fischer dynamic programming and Hyyrö's block-based
bit-parallel algorithm, and a value is reported only when the two agree. Segments are paired by segment id and
occurrence. A base segment that the final text lacks, by id and occurrence, is listed rather than dropped, so a lost
segment shows.

**Outputs** (the development plan, §4.1, "Two distance outputs"):
1. **The contract figure:** the distance from pure to final over every segment of any origin, computed for each of
   the 133 units the study counts (P2: the preface left out), with the final text taken at the end-of-editing tag.
   It reports *n complete of 133*, plus the reviewed share of the rest. The per-unit values are computed, but
   published only as aggregates under the cell rule (P10): each unit has one owner, so a per-unit figure would point
   at an editor, and the contract publishes results only in aggregate (P1).
2. **The research decomposition,** by origin and segment type:
   - pure → served, served → final and pure → final;
   - hand effort, measured from the text after the last whole-text assist (P7);
   - each unit as it stood at its first completion;
   - changes after completion (B3's term propagation) reported separately.

## P5. Time

**Where time is captured.** On the two pages where editing work is done: the segment editor, and the book glossary
page, where head editors decide terms (the design, B-1). Time on any other page is not captured, including the shared
terminology page `/terminology`, where chemistry's terms are not decided.

**The tick** (the design, §7.4). While the page is visible and focused, the browser records one tick every
`TICK_MS`, whether or not anything happened, until the time since the last activity exceeds `TICK_IDLE_CAP_MS`, and
resumes at the next activity. Activity is a trusted keydown, mouse-down, wheel, scroll, input or touch event. A tick
holds:
- `seq`, a sequence number per session (a gap is a loss, P8), and `kind`, `tick` or `modal`;
- `durMs`, from `performance.now()`, capped at `TICK_MS` for a tick; time spent away never becomes a duration;
- `idleMs`, the time since the last activity, and `acts`, the activities since the previous tick;
- on the first tick after the editor returns to the page, `awayMs` and whether they returned to the same segment;
- the active segment (chapter, module, segment, occurrence), on the segment editor;
- `wallMs`, the computer's clock, kept only to detect clock anomalies (P8);
- the **mode** and the server's time, both set by the server.

A **modal record** is written for each native confirm, prompt or alert, with its purpose (`propagation`,
`review-note` or `other`) and its whole length.

**The mode** is set by the server (the design, §7.6):

| Page | Condition | Mode |
|---|---|---|
| book glossary | — | `term-decision` |
| segment editor | a modal record with purpose `propagation` | `propagation` |
| segment editor | the editor holds the chapter | `editing` |
| segment editor | someone else holds it | `review` |
| segment editor | no one holds it, or the lookup failed | `unassigned` |

A head editor working in a unit someone else owns is in `review` mode, even while editing there: head editors may edit
anywhere in their book.

**Active time** is computed at analysis, never in the browser (the design, §8.3), so the idle threshold can be applied
across its whole range. A tick covers the interval `(t − durMs, t]`, and the last activity was at `t − idleMs`. Its
active part is the portion of that interval within the idle threshold after the last activity:
`clamp(idleThresholdMs − (idleMs − durMs), 0, durMs)`.
- **Reading time counts** as active time (the SD6 row).
- **A modal record** counts in its mode; how much of it counts is a proposal: `[PROPOSED]` (P15, item 9).
- **A tick without `idleMs`** has no active part, and each session reports how many it had; this is a proposal:
  `[PROPOSED]` (P15, item 22).
- **Lookup time:** an absence of at most the lookup limit that returns to the same segment is its own component and is
  never added to active time.
- **Overlapping sessions** of one editor, on two browsers or devices at once: how they count is a proposal,
  `[PROPOSED]` (P15, item 7).
- **Components reported separately:** review-mode time, lookup time and term-decision time (the SD6 row; B-1).

**Metric.** Active time per 100 English source characters is primary; per English source word and per 100 Icelandic
characters are secondary (the development plan, §4.1). The characters counted are defined in P6. Which modes make up
the primary figure is a proposal: `[PROPOSED]` (P15, item 16).

**Open:**
- the estimand's exact form, `[RULING NEEDED]` (P15, item 1);
- the idle threshold and its sensitivity range, `[RULING NEEDED]` (P15, item 2);
- the lookup limit, `[RULING NEEDED]` (P15, item 3).

**The parameter block.** Every number the code also uses is held once here, in the block below. Its keys are the
names of the code's constants, and a test asserts that the code and this block agree (the design, §6.2). `null` marks
a value not yet ruled; the freeze fills every one. `TICK_IDLE_CAP_MS` is provisional: it must be at least the top of
the sensitivity range once that is ruled (the design, §7.12). `CELL_FLOOR` is the cell rule's floor (P10).

```b1-params
{
  "TICK_MS": 5000,
  "TICK_IDLE_CAP_MS": 1800000,
  "QUEUE_MAX": 720,
  "BEACON_MAX_BYTES": 60000,
  "INGEST_MAX": 1000,
  "SESSION_RETRY_MS": 300000,
  "PREV_SESSIONS_MAX": 20,
  "OUTAGE_CHECK_MS": 300000,
  "CELL_FLOOR": 3,
  "IDLE_THRESHOLD_MS": null,
  "IDLE_SENSITIVITY_RANGE_MS": null,
  "LOOKUP_LIMIT_MS": null,
  "LOSS_LIMIT_SHARE": null
}
```

## P6. Character counting

Which characters enter the denominator is a proposal: `[PROPOSED]` (P15, item 5). It is the English source characters
of every segment in the unit, after P4's normalisation: a `[[MATH:n]]` counts as one character, and a marker counts
only its kept inner text. The Icelandic character count applies the same rule to the final text. Source words are
counted by P4's word definition.

## P7. Assists

The event log keeps three vocabularies apart (the served-version design, §5.10):
- **the write path**, set by the server: `editor-save`, `propagation`, `re-attach`, and reserved values for later
  routes. `propagation` (today's repetition route) and `propagated` (B3's term propagation in inflected forms) are
  different write paths and are never merged in analysis. `propagation` writes only into chapters the propagating
  person holds, head editors included, and only an admin's reaches every chapter (design two, IR-16), so nobody else
  can change another editor's starting text this way. A press on "Beita víðar" that finds nothing it may write
  propagates nothing: no propagated edit, no propagation event and no modal record. A pane with unsaved text is saved
  first, as an ordinary `editor-save`, before the button looks;
- **the item type**, claimed by the client for each item in a save: `repetition-insert`, `term-insert`,
  `markup-wrap`, `ai-suggestion`, `rule-suggestion`, `draft-restore`, `returned-restore`. `returned-restore` (interface
  design two, card IR-11) is a returned row's own text put back in the box by the row's button: the editor's own work,
  not machine help, and a whole-text assist. The server marks it `validated` only when its text is one of that editor's
  returned texts that the save superseded;
- **the acceptance origin** of a machine-translation acceptance: `single` or `keyboard-stream`. What each covers is
  `[PROPOSED]` (P15, item 23; decision record
  [`2026-12-13-keyboard-stream-covers-in-box-contested-rows.md`](../decisions/2026-12-13-keyboard-stream-covers-in-box-contested-rows.md)):
  `single` is the row's green confirm button, clicked or pressed from the keyboard while it has the focus;
  `keyboard-stream` is Ctrl/Cmd+Shift+Enter, pressed either in the stream (with the focus outside any open box, on
  the row at the cursor, which has no edit of any status in the page's copy of the unit; it is the highlighted row
  except while an answer is awaited and after an answer other than a success or a 409) or with the focus inside a
  row's open box (that row, whenever it draws its green confirm button and holds no unsaved text and no new note or
  category, whatever its history, contested rows included). Before the Pass 1
  design of 2026-12-13 (card IR-04), the key confirmed the row at the cursor wherever the focus was, an open box
  included, so `keyboard-stream` covered only rows with no edit in the page's copy of the unit.

Assists are labelled by type and reported as their own category. Hand effort is measured from the text after the last
whole-text assist (P4). Since the 2026-11-24 record, the term pass is no longer shown to editors, so some item types
may never occur; each is reported as found. An item stays in the record when its characters are taken out again with
Ctrl+Z, which since design two (IR-17) works after a format button and after a term from the lookup: the item records
that the help was used, and the saved text shows whether its words were kept. A term from the lookup goes only into a
box whose pane is open; with none open it is copied, and no item is recorded.

## P8. Data quality

- **Loss.** A session's loss is the share of its sequence numbers that never arrived, counted against its final
  sequence number where that is known (the design, §7.5). How a session whose end is unknown is counted, and the loss
  limit, are proposals: `[PROPOSED]` (P15, item 6).
- **Withdrawal.** A withdrawal before publication means the results are recomputed without that editor; aggregates
  already published stay (the served-version design, §5.15, which gives this rule to the protocol).
- **Sessions whose end is unknown** (no final sequence number ever arrived) are counted and reported as their own
  figure, and are never dropped.
- **Outages of the research file.** An in-process monitor records each change between available and unavailable,
  every 5 minutes, without naming anyone (the design, §7.5). Time lost to an outage is reported as outage windows, to
  the nearest 5 minutes, never as a per-session rate. A session refused during an outage leaves no row at all.
- **Clock anomalies** are flagged and reported: `[PROPOSED]` (P15, item 8).
- **Ticks without `idleMs`** are counted and reported per session: `[PROPOSED]` (P15, item 22).
- **Overlapping sessions** of one editor: `[PROPOSED]` (P15, item 7).
- **Units where a non-consenting editor acted.** An act by an editor who has not consented is never logged, so where
  such an editor approved, rejected or applied a consenting editor's work, the unit's completion cannot be derived
  from events alone (the served-version design, §5.9). How such units are counted: `[PROPOSED]` (P15, item 15).
- **Every exclusion is reported,** with its count and its share of the population.

## P9. Strata and exclusions

- **Chapters 1–2:** captured, and reported as their own stratum.
- **The `chapter-metadata` units:** `[PROPOSED]` (P15, item 12).
- **[USER]'s own edits:** a declared stratum or excluded, recorded in `editor_keys.stratum` (the served-version
  design, §5.16): `[RULING NEEDED]` (P15, item 4).
- **Calibration data,** from the scripted calibration and the stopwatch check, is never in the population. Both run on
  throwaway databases (the design, §8.4 and §8.6).

## P10. The cell rule

- Figures come only from pools of all editors, or from breakdowns along dimensions every editor contributes to.
- **Each cell holds units from at least three editors.** [USER] ruled three on 2026-11-26, checking the consent text
  against the data protection act (Act 90/2018, data minimisation): with about five editors, a cell of two would let
  each member work out the other's figures by subtraction (the SD6 row).
- Never by chapter, chapter group or calendar period. P11's figures by period meet this rule as P15 item 19 proposes.
- Never complementary cells, whose difference would expose a smaller group.

## P11. The intervention calendar

- Each change to the editing tool reaches every editor at once and is dated. A frozen file cannot hold the dates, so
  where they are kept is a proposal: `[PROPOSED]` (P15, item 17).
- The line telling consenting editors that their active time is recorded is present from the first unit.
- Figures by period are descriptive only. How they square with P10's "never by calendar period" is a proposal:
  `[PROPOSED]` (P15, item 19).
- Each unit's sequence number within its editor's work is a learning covariate.

## P12. No re-extraction

Chemistry is not re-extracted between the freeze and the end of editing, except as a dated protocol event with an old
→ new id map applied to every B1 table (the development plan, §4.1). Who writes the map is a proposal: `[PROPOSED]`
(P15, item 14).

## P13. The derived dataset

As [USER] decided it (the design, §6.3, decision B-4):

- **What it holds:** aggregate tables only, each cell at the three-editor floor (P10), with nothing about an
  individual editor; not de-identified per-unit rows. The tables are the published figures, plus the finer aggregates
  needed to check them; their list is a proposal, `[PROPOSED]` (P15, item 18).
- **Who makes it, and when:** [USER], after the last planned publication and before the raw research rows are deleted
  on **31 December 2029** (the retention dates,
  [record](../decisions/2026-11-21-retention-dates-2028-2029-2030.md)). It is built from the research database, so no
  Claude session makes or reads it.
- **Where it lives:** an encrypted file in [USER]'s own storage, off the server. Never in `research.db`, never in
  `research-exports/`, never in either backup tier.
- **Its server record:** one `research_derived_datasets` row holding its absolute path and sha256 as built. The
  retention script refuses to delete while no such row names a path outside everything that run deletes
  (`server/scripts/research-retention.js`, decision 12).
- **Its deletion:** on **31 December 2030**, [USER] deletes the file and every copy and records the deletion in the
  register; the server row stays as the record that the set existed. [USER] sets a calendar reminder at the freeze.

**Analysis copies** of the raw data: where they live, `[PROPOSED]` (P15, item 13).

## P14. Amendments

- **A frozen protocol is never edited.** A change after the freeze is a new, dated file in `docs/research/` that gives
  its reason and cites this file's sha256. Each amendment is registered on OSF as this file is.
- **B2's change categories and validation design** join as the first amendment,
  `b1-amendment-01-b2-categories.md`, before any B2 data exists (the design, §6.6).

**The freeze** (the design, §6.5), in order:
1. the scripted calibration passes on `main`;
2. [USER]'s stopwatch check passes (every stretch within one tick, plus an allowance for reaction time,
   `[PROPOSED]`, P15 item 11), and its result is recorded in the register;
3. the log exemption for research routes is confirmed on production and recorded in the register;
4. [USER] rules every value in P15;
5. the freeze change fills the values in, replaces this file's banner with `Status: FROZEN <date>`, fills the
   parameter block and the code's constants together, and pins this file's sha256 in `server/lib/b1Protocol.js`;
6. a tag, `b1-protocol-v1`, on the merge commit;
7. [USER] registers the identical file on OSF, quoting the tag and the sha256;
8. a registration record, `b1-protocol-registration.md`, gives OSF's DOI, the date, the tag and the sha256. It is a
   new file, so this one is not touched.

From step 5 on, a test fails if this file changes, and no consent text can be listed before it.

## P15. Values open for [USER]

Each value below is ruled at freeze step 4 (P14). Items 1–4 are the SD6 parameters the development plan leaves open.
Items 5–19 and 22 have no source that fixes them, so this draft proposes each with its reasoning. None of them changes
what the instruments capture: most are applied at analysis, item 11 is a calibration criterion, and items 14 and 17 are
procedures. Items 20–21 are questions about the registered file itself. Item 23 states what a recorded value covers,
and [USER] ruled on 2026-12-13 to keep its in-box case; the decision record is
[`2026-12-13-keyboard-stream-covers-in-box-contested-rows.md`](../decisions/2026-12-13-keyboard-stream-covers-in-box-contested-rows.md).

| # | Value | Marker | Options, or the proposal and its reasoning | Fills |
|---|---|---|---|---|
| 1 | The estimand's exact form | `[RULING NEEDED]` | Total active time over total characters, or the mean of per-unit rates. The development plan leaves it open | P5 |
| 2 | The idle threshold and its sensitivity range | `[RULING NEEDED]` | Fixed before any data; no source gives a number. The range's top must not exceed the capture cap, `TICK_IDLE_CAP_MS` (provisionally 30 minutes) | P5; `IDLE_THRESHOLD_MS`, `IDLE_SENSITIVITY_RANGE_MS` |
| 3 | The lookup limit | `[RULING NEEDED]` | Fixed before any data; no source gives a number | P5; `LOOKUP_LIMIT_MS` |
| 4 | Whether [USER] is a participant | `[RULING NEEDED]` | A declared stratum, or excluded | P9 |
| 5 | Which characters enter the denominator | `[PROPOSED]` | The English source characters of every segment in the unit, after P4's normalisation; a `[[MATH:n]]` counts as one character, and a marker counts only its kept inner text. Every segment, because the contract figure covers every segment of any origin | P6 |
| 6 | The loss limit, and the loss of a session whose end is unknown | `[PROPOSED]` | Where a session's final sequence number never arrived, its loss is counted against the highest number received, and the session is also counted among those whose end is unknown (P8). A session missing more than 10% of its sequence numbers is left out of the time figures; the left-out share is reported, and the figures are also reported with no session left out. Reasoning from the instrument: a failed send keeps its queue, the last beacon carries the tail, and the next session request recovers a lost final sequence number, so loss should be near zero; a session past a tenth has had a transport failure its time total cannot absorb | P8; `LOSS_LIMIT_SHARE` |
| 7 | Overlap | `[PROPOSED]` | Two sessions of one editor key whose tick intervals intersect. The intersecting span is counted once, and the overlap is flagged. Within one browser it cannot happen, since a tab ticks only while it has focus; it takes two browsers or devices. Each instant of such overlap comes off the later session once, however many of its records claim it. Records of one session whose wall-clock spans overlap each other are not netted: only a backward clock jump or a millisecond of rounding between the two clocks the client reads causes it, their durations come from the page's own clock, and item 8 flags a jump | P8 |
| 8 | Clock anomalies | `[PROPOSED]` | A wall-clock step that disagrees with the summed tick durations by more than one tick. Flagged and reported, never a reason to exclude, because no duration comes from the wall clock | P8 |
| 9 | How a modal record counts | `[PROPOSED]` | In its mode, up to the idle threshold. Reading a confirm box is work, but an alert left open over lunch is not. The record keeps the modal's whole length, so this can be ruled otherwise | P5 |
| 10 | The marker classes | `[PROPOSED]` | The table is the `b1-marker-classes` block in P4: keep inner text, one token, or the literal character (`lb`, `rb`), for each marker type of the extractor's taxonomy; none is dropped outright. Two tests pin it: the block equals the code's table, and every marker type in the study books' English, MT and AI-revised layers is classified | P4, P6 |
| 11 | The stopwatch allowance for reaction time | `[PROPOSED]` | **2 seconds per stretch boundary**, on top of the one-tick tolerance (5 s): a stretch is judged within 5 s plus 2 s for each of its two ends. The stopwatch is pressed by a person who must notice that their activity changed, find the stopwatch and press it; the instrument ticks every 5 s, so a boundary the person marks late by up to about 2 s cannot be told from a tick-sized error and should not fail the check. It is not larger because 2 s is already the time to see and press, and a longer allowance would start to hide a real one-tick error. The runbook, `docs/research/b1-stopwatch-check.md`, applies it | P14, freeze step 2 |
| 12 | The `chapter-metadata` units | `[PROPOSED]` | Outside the 134, because they are not module files; captured like any unit; reported as their own stratum. Each holds one title segment, too little to pool with the population's units | P2, P9 |
| 13 | Where analysis copies of the raw data live | `[PROPOSED]` | Only in [USER]'s own encrypted storage, off the server and outside both backup tiers, never read by a Claude session, and deleted with the raw rows by 31 December 2029. They hold what the research database holds, so they keep its date and its protections | P13 |
| 14 | Who writes the re-extraction id map | `[PROPOSED]` | The change that re-extracts, as a dated amendment (P14) carrying the map as a committed file and the script that applies it to every B1 table; [USER] runs the script on production. The map is then reviewable and the research rows are touched only by [USER] | P12 |
| 15 | Units where a non-consenting editor acted | `[PROPOSED]` | A unit is *fully captured* only when its signed-off text can be derived by value from logged events and the end-of-editing text; otherwise it is *partly captured*: counted and reported, left out of per-unit time rates and of completion and suggestion-precision figures (suggestion precision: editors' accept and reject rates per category for the suggestions shown to them, [record, 2026-10-28](../decisions/2026-10-28-ai-term-pass-as-editor-suggestions.md), decision 4), and never imputed. The contract distance figure is computed from committed text, so it includes every unit | P8 |
| 16 | Which modes make up the primary time figure | `[PROPOSED]` | `editing`, and `propagation` (reading the confirmation before an edit propagates to repeated segments, which is part of making the edit). `review`, `term-decision` and lookup time are reported as their own components (the SD6 row; B-1), and `unassigned` time is reported on its own and never enters the primary figure, since it cannot be attributed to an owner's work | P5 |
| 17 | Where the intervention calendar's dates are kept | `[PROPOSED]` | In the project's work register, dated when each change reaches editors; the analysis reads the dates from there. A frozen file cannot hold them, and the register is the project's dated record of what shipped | P11 |
| 18 | The derived dataset's tables | `[PROPOSED]` | For each published figure, its cell table (the cell, its number of editors and units, its characters and the figure); for time, the totals by mode and component with their denominators; for distance, the totals by layer pair, segment class and level; and P8's data-quality counts. Every cell at P10's floor. Fixed in full once items 1 and 16 are ruled | P13 |
| 19 | How figures by period meet the cell rule | `[PROPOSED]` | P10 forbids cells by calendar period and P11 allows figures by period as descriptive only; both come from the development plan's §4.1. Proposed reading: a figure by period is computed only to describe the intervention calendar, over all editors pooled, with each period holding units from at least three editors (P10's floor), and it is never used to estimate an effect of a change or to compare editors. P10's ban then covers every other figure | P10, P11 |
| 20 | How the registered file names the investigator | `[RULING NEEDED]` | This draft writes `[USER]`, as every committed file in the repository does | the whole file |
| 21 | Whether the registered file carries the contract's credit sentence | `[RULING NEEDED]` | The sentence lives in a private file outside the repository and is not quoted here | the whole file |
| 22 | A tick without `idleMs` | `[PROPOSED]` | None of it counts as active time, and each session reports how many such ticks it had. The real client sends `idleMs` on every tick; the ingest admits a tick without one (a modal record carries none by design), so such a tick is a client defect whose idle time is unknown. Counting it as active would add time nobody measured, while counting none of it loses at most one tick's length per tick, and the count shows how much. Not seen in the calibration, which asserts the count is 0 | P5, P8 |
| 23 | What each acceptance origin covers | `[PROPOSED]` | `single`: the row's green confirm button, clicked or pressed from the keyboard while it has the focus. `keyboard-stream`: Ctrl/Cmd+Shift+Enter, either in the stream, with the focus outside any open box, on the row at the cursor (a row with no edit of any status in the page's copy of the unit; the highlighted row, except while an answer is awaited and after an answer other than a success or a 409), or with the focus inside a row's open box, on that row, whenever it draws its green confirm button and holds no unsaved text and no new note or category, whatever its history, contested rows included. Before the Pass 1 design of 2026-12-13 (card IR-04), the key confirmed the row at the cursor wherever the focus was, an open box included, so `keyboard-stream` covered only rows with no edit in the page's copy of the unit. The in-box case comes from the build's ruling T4-c7, which keeps the two values the event log already had instead of adding a third; [USER] ruled on 2026-12-13 to keep it, in the decision record [`2026-12-13-keyboard-stream-covers-in-box-contested-rows.md`](../decisions/2026-12-13-keyboard-stream-covers-in-box-contested-rows.md). The date the change reaches editors is kept in the register (item 17). The two cases are not told apart by the acceptance or by the ticks: the acceptance's body (`buildAcceptBody`) and its `mt-accept` event carry the origin and nothing about an open box, and a tick's context names an open box's segment when a box is open (the one holding the focus, else the first) and the highlighted row's otherwise, without saying which (`tickContext`), and nothing else a tick records says which. Only a `keyboard-stream` acceptance of a row for which the page's copy of the unit held an edit at the moment of the press can be attributed, to the box, since the stream never offers such a row. That copy is the unit as last loaded, changed since only by the answers to the page's own requests (a withdrawal of one's own pending edit removes the edit with no new load), and nothing a research figure may read records it (P3): whether the recorded data can reconstruct it is not established, and the decision record sets out what is missing | P7 |
