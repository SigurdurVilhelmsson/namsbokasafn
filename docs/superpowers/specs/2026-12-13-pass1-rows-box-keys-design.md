# Pass 1 editor: the rows, the edit box and the keys (IR-01 to IR-09, and IR-12)

> **Proposed 2026-12-13, and approved by [USER] the same day: yes to all five questions in §6, and the five wordings
> as written.** Status lives in the register
> (`docs/plans/2026-07-21-post-item17-followup-campaign.md`). [USER] answered "Design it now" to each of these cards on
> 2026-12-12: one short design, approved before anything is built. The other Pass 1 cards (IR-10, IR-11 and IR-13 to
> IR-19) come in a second design.

## 1. Why these ten together

They are about the same few things: where a row stands, what its box shows, and which row a key or a button acts on.
Six of them can lose text, or record something the editor did not mean. They touch the same lines of code, so one
branch and one test run cover them.

All of them change the work that the study times. So each is live before the first study unit opens, or waits until
after the study. The target for the last change is 22 December, and the limit is 28 December.

## 2. What an editor will notice

**IR-01. The rows stay where they are drawn.** The line that says your time is recorded gets its space from the start,
so it no longer pushes the rows when it arrives. When nothing is recorded, the space (about 35 px) is empty.

**IR-02 and IR-08. The box shows the whole text, and the cursor stands where you click.** The box grows and shrinks with
its text. It has no scrollbar of its own, and it is never smaller than today. Marker codes keep their colour but are no
longer bold, because the bold moved the words.

I tried this in Chromium 159 with the page's own styles, the units' real text and the editor's column width:

| Unit (texts) | Boxes that hide text today | With the change | Clicks in the wrong word today | With the change |
| ------------ | -------------------------- | --------------- | ------------------------------ | --------------- |
| m68664 (76)  | 30                         | 0               | 23 of 82                       | 0 of 89         |
| m68700 (313) | 93                         | 0               | 6 of 50                        | 0 of 60         |
| m68738 (171) | 33                         | 0               | 6 of 55                        | 0 of 60         |

The trial also found a trap: a growing box made the Icelandic column up to 108 px wider in m68700, and thousands of
pixels wider with one long link. One more line of CSS stops that, and the columns then keep today's width.

**IR-05. The box and "Vista" are in the window when a row opens.** This holds for "Breyta", for save-and-next, and for a
suggestion or a hint that opens a row. If they are in view already, nothing moves. If the row is taller than the window,
the box wins and the top of the English can be out of sight.

**IR-07. Long rows show all their text.** English and Icelandic stand side by side, and the wheel always scrolls the
page. While a row is open for editing, its old Icelandic text keeps today's limit, so the box is not pushed down.

**IR-03. "✓ Staðfesta upphafstexta" is grey while the row holds unsaved text.** "Vista" or "Hætta við" frees it.

**IR-04. Ctrl+Shift+Enter acts on the row you are in.**

- In an open box with unchanged text, it confirms that row.
- If the box holds unsaved text, it confirms nothing and shows today's "1 óvistuð breyting".
- If only the note or the category has changed, it confirms nothing and shows today's message about that. Otherwise the
  note would be lost.
- With no box open, it confirms the highlighted row, as today, but only if you can see that row in the list. If a filter
  hides it, the key moves the highlight to a row that is shown, and the next press confirms.
- Holding the key down confirms one row, not one after another.

**IR-06. Escape closes the term box first.** The text and the row stay as they are, and the next Escape does what it does
today. When the version history or the discussion window is open, Escape never reaches the row behind it.

**IR-09. Head editors no longer see the buttons the server refuses on chemistry.** "Ferill (innsetja → birta)" and "Vista
samþykkt í skrár" disappear for them, which brings the first row about 230 px up (an estimate). Admins see both, as today.

**IR-12. Enter opens the highlighted row,** or the row whose text you clicked, when no field, button or list is active.
After Escape closes a box, Enter opens the same row again. This is the only new feature of the ten, so it is built last,
and it is the one to drop if time runs short.

## 3. What stays, and what is not solved

- What "Staðfesta", "Vista" and the review buttons send to the server, the drafts and the saving are unchanged.
- **A row can still move in three cases:** when the review bar goes away after the last approval, when a late hint about
  a repeated text adds a line to a row, and when the font loads on a first visit.
- **A note or a category with unchanged text is still lost if you press the green button.** That is so today.
- **Units get longer.** The review measured 7 to 42% for three units. The filters and the lookup are then further away,
  until IR-14 is built.
- A few texts are very tall. The tallest, a table summary in an appendix, gives a box of about 11,500 px. 61 of the
  22,484 texts are taller than a window.

## 4. What the study sees

- **Nothing new is recorded, and no recorded field changes.**
- Confirmations that nobody meant go away: the click that lands on the wrong button, the green button over unsaved text,
  and the key that confirms a row out of sight.
- After IR-04, a confirmation by key can name another row than it would today: the one the editor was in.
- Scrolling counts as activity today, and still does. There is less of it inside boxes and more of it on the page.
- Enter makes a correction quicker to start. Opening by key and by mouse cannot be told apart in the data, so every
  editor has to be told about the key before the first unit.
- The B1 calibration has to pass again on `main` after the merge, as after every change.

## 5. Approaches

1. **All ten on one branch, one commit for each group (recommended).** One review, one calibration, one deploy. IR-12 is
   the last commit, so it can be left out without touching the others.
2. The faults first (IR-01 to IR-06), then the rest on a second branch. Safer if the dates get tight, but the edit box
   (IR-08) and where the page scrolls (IR-05) belong together, and the calibration runs twice.
3. Only IR-01, IR-03, IR-04 and IR-06. The smallest, and it removes the false confirmations. The editors keep the small
   box, the cut rows and the wrong cursor.

For the box itself there were two ways. The recommended one uses a feature of the browser and no code. In a browser
without it, the box stays as small as today, but the cursor is still right (no wrong click in the trial). The other way
works in every browser, but text can be cut off if some later change forgets to update the copy behind it.

## 6. For [USER]

**Questions.** My recommendation is yes to each.

1. May the box grow without a limit, also for the few very tall texts? A limit would bring back the inner scrollbar.
2. When a row is taller than the window, may the box and "Vista" win over the top of the English?
3. Should a held Ctrl+Shift+Enter stop confirming one row after another?
4. May head editors lose "Útgáfusaga" on chemistry while saving to files is on hold? It stands in the panel that goes
   away. They can read it today but cannot restore anything.
5. Should Enter (IR-12) go in before the freeze, if the other nine are finished first?

**One thing to ask the editors:** which browser they use. The growing box needs Chrome or Edge 123, Safari 26.2 or
Firefox 152, or newer.

**Wording to approve.** Everything else reuses text that the page shows today.

| Where                                               | Suggested text                                                                                                                |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| IR-04, when the filters hide every row that is left | Síurnar sýna enga fleiri óyfirfarna búta.                                                                                     |
| IR-12, the tooltip on "Breyta"                      | Breyta bútnum (Enter þegar hann er auðkenndur)                                                                                |
| The guide, at Ctrl+Shift+Enter (IR-04)              | Ef þú ert í opnum textabút er það hann sem er staðfestur, nema þar sé óvistaður texti. Textabútum sem síurnar fela er sleppt. |
| The guide, before today's text at Esc (IR-06)       | Loka hugtakaglugganum ef hann er opinn. Annars:                                                                               |
| The guide, a new line for Enter (IR-12)             | Opnar auðkennda textabútinn til breytinga, eða þann sem þú smelltir á. Virkar ekki þegar reitur, hnappur eða listi er virkur. |

## 7. For the builder

Read from the code at `d966748d0`. Two readers traced each card, and the second tried to refute the first.

Build order, one commit for each line, tests first:

1. **IR-01, IR-09.** The recording line keeps its `hidden` attribute, because `activity-ticks.js` reads it as the switch;
   only CSS in `segment-editor.html` changes. The page learns about the holds from the unit's own answer
   (`pipelineRefusedFor`, `applyHeld`, from the functions the guards use), not from the chapters answer, which can arrive
   after the unit on a link from Heim. `researchBoundary.test.js` pins that answer's keys; the two new ones are a setting
   of the book, with no time and nothing about a person. `loadApplyStatus` starts with the hold's text when it is known.
2. **IR-07.** `.segment-content` loses `max-height` and `overflow-y`; `.segment-row.editing` keeps them for the Icelandic
   cell. One `scroll-padding-top` on `html`, shared with IR-05. `paintCursor` uses `block: 'start'` for a row taller than
   the window less that padding.
3. **IR-02, IR-08, IR-05.** `field-sizing: content` and `contain: inline-size` (on the wrapper) inside `@supports`,
   `scrollbar-gutter: stable` outside it, no bold in `.marker-hl-delim`. In `openEditPanel`, draw the preview first, then
   focus with `preventScroll`, then one helper shows the box. `insertRepetition` and `acceptSuggestionGroup` set their
   text after the row opens, so they need the helper too. A restored draft must not move the page while someone types.
4. **IR-03, IR-04.** One rule, "does this row hold unsaved text" (`keepsRowInPlace(id) || savesInFlight.has(id)`), for the
   button, for `acceptSegmentAndAdvance` and for the key. `served-base-client.spec.js` clicks the green button over typed
   text, as its proof that the request carries the row's own text. That proof is kept another way, not dropped.
   `nextUnhandledAfter`'s pinned line stays as it is; the new test is a line of its own before it.
5. **IR-06.**
6. **IR-12.** It asks for the painted highlight, not the variable behind it, and for all four modifier keys to be up.

Every test is written first and seen to fail. For IR-01, IR-05 and IR-07 the tests measure positions in a real browser.
The box tests run with scrollbars that take up room, with a control that proves it. The fallback has its own case, and
so has a long link in a narrow column. What a key press costs in the longest units is measured again in the build: in the
trial it was a few milliseconds with and without the change, but other programs were running at the same time. The
trial's scripts are kept off-repo (`~/.cache/namsbokasafn-audit/2026-12-13-interface-design-1/`).

**Found on the way, not part of this design:** `apply-and-render` has no check of its own for the publishing hold. The
hold on saving to files stops it first today. If that one is lifted alone, a head editor could publish chemistry with
"Vista + Birta".
