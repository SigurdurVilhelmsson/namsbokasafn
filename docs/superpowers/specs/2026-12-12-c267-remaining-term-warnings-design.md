# Hide the last two displays of the term warnings (§C267)

> 🧊 **APPROVED by [USER] 2026-12-12** ("I approve the §C267 design; build it test-first, don't push."). Frozen from
> that date: this is the design record (evidence, never status). Status lives in the register
> (`docs/plans/2026-07-21-post-item17-followup-campaign.md`, §C267).

## 1. Intent

On 2026-11-29 [USER] ruled that the segment editor hides the term warnings until it is settled what the check should
cover (§C267, option A). The reason: on production 1.12 warnings per segment, 44.7% of segments flagged, and at least
a third of the "missing" and tie warnings on correct text or a wrong sense. In a study of editing effort, a warning on
correct text can prompt an edit the comparison then counts.

The change built that day switched off three displays. Two more show the same warnings, and neither the measurement
nor the ruling's entry named them:

| Display | Where | Who sees it |
|---|---|---|
| The list "Hugtakafrávik" in "Yfirlit yfirlesara", above the rows | `segment-editor.js`, `loadTerminologyReport()` | head editors and admins |
| The message "Hugtakaviðvörun: …" after a save | `segment-editor.js`, the save path | everyone who saves |

The three chemistry editors are head editors in the study (SD4 (b)), so they would meet both.

**Ruled by [USER], 2026-12-12:** "Option A, including the "Hugtakaviðvörun" save message, and it goes live before the
freeze."

## 2. What changes

All of it in `server/public/js/segment-editor.js`, behind the switch that already hides the other three,
`TERM_ISSUES_SHOWN = false`:

1. **The list.** The page no longer asks the server for the report and draws no list, when a unit opens or after a
   save, an acceptance or an approval. "Yfirlit yfirlesara" stays, with its button "Endurtekningar í kafla".
2. **The save message.** It is not shown.
3. **The comment at the switch** names all five displays, and says the list needs a place and a limit before it is
   switched back on: it has no cap on terms and stands above the rows.

## 3. What does not change

- The other messages after a save: a number that differs from the English, and English left untranslated.
- The highlighted terms and the box a click on one opens, the "hugtök" count, the term lookup, the AI-review flags,
  the machine-translation findings and the GG suggestions.
- The server. It still computes the warnings, answers the report's address and returns `termWarnings` with each save,
  as §C267 left it ("only their display is off"). So switching them back on is one line, and no logged field changes.
- No new Icelandic text. The editor guide mentions neither display, so it needs no change.

## 4. Approaches considered

- **One switch for all five (chosen).** The displays show the same warnings under one ruling, so they go off and come
  back together.
- **A button that opens the list** ([USER]'s option B). Not chosen: it still puts the false warnings in front of study
  editors who open it.
- **The open row's terms in its editing box** (option C). Not chosen now: it changes the task the study measures.
- **Removing the code and the server route.** Not proposed: §C267 hides the warnings until the check is defined, it
  does not drop them.

## 5. Tests, written first

In `server/e2e/term-issue-flags-hidden.spec.js`, which already covers the first three. Each new test must fail on
`main`'s code for the right reason before anything is changed.

1. **The list, when a unit opens,** as head editor and as admin, with the report stubbed to hold a warning: no list
   and no request for the report. Control: the box and its button are there.
2. **The list, after a save:** still no request for the report once the page has refreshed its panels. Control: the
   refresh itself happened.
3. **The save message,** with a stubbed save that returns one term warning and one number warning: the number message
   appears (the control) and the term message does not.
4. **The server still computes both:** the report's address answers with its list. That a save returns `termWarnings`
   is already pinned by `servedSaveRoute.test.js`.

Then each of the two gates is removed in turn, to see that its own tests fail. The whole unit suite, the browser suite
(with the B1 calibration in it), lint and the format check run before the branch is called done.

## 6. Effect on the page

Measured on a local server with the committed glossary, as head editor, at 1440 × 900. Distance to the first row:

| Unit | Now | After |
|---|---|---|
| ch03 m68700 | 10,930 px | 5,464 px |
| ch01 m68664 | 7,962 px | 4,054 px |
| ch05 m68724 | 8,076 px | 2,690 px |

What is left above the rows is mostly the figure-text panel. It is a separate fix and not part of this one.

> ✏️ **CORRECTED 2026-12-12, after the approval: the table above is too low, before and after.** It was measured while
> the figure panel's pictures, which load only when scrolled near, were still missing. Measured again the same day,
> with the built change and after scrolling to the first row, so that every picture was in place (same local server,
> head editor, 1440 × 900):
>
> | Unit | Now | After | After, without the figure panel |
> |---|---|---|---|
> | ch03 m68700 | 12,755 px | 7,290 px | 927 px |
> | ch01 m68664 | 8,583 px | 4,675 px | 994 px |
> | ch05 m68724 | 9,295 px | 3,910 px | 994 px |
>
> The decision does not turn on these numbers: the list goes because its warnings are hidden (§1).

## 7. Getting it live

This changes the segment editor, one of B1's two instrumented pages. So the order is: approval, build and review on
the local branch `fix/c267-remaining-term-warnings`; a push and a PR on [USER]'s word; the merge; the calibration
passing on `main` with it in; [USER]'s deploy; then the stopwatch re-run at that commit, and the freeze PR. [USER]
holds the re-run until then. Any other editor fix meant for before the freeze should go live in the same window, by
19 December, so that the re-run is done once.
