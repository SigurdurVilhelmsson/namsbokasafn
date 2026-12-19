# Pass 1 editor: messages, undo, returned rows and finding your way (IR-10, IR-11, IR-13 to IR-19)

> **Proposed 2026-12-13, and approved by [USER] on 2026-12-18 with approach 1 of §5: yes to questions 1, 3, 4, 5
> and 7 in §6, and the IR-11 and IR-16 wordings as written. On 2026-12-19 [USER] answered the rest as recommended:
> yes to questions 2 and 8, question 6 after the study, and the IR-14 and IR-15 wordings as written.**
> Status lives in the register
> (`docs/plans/2026-07-21-post-item17-followup-campaign.md`). [USER] answered "Design it now" to each of these cards on
> 2026-12-12. It follows [the first design](2026-12-13-pass1-rows-box-keys-design.md) (IR-01 to IR-09, and IR-12) and is
> built after it.

## 1. What this one is for

The first design mends the rows, the box and the keys. This one covers the other nine Pass 1 cards. They are less tied
together, so each can go in, or wait, alone.

Like the first ten, they change the work that the study times. Each is live before the first study unit opens, or waits
until after the study. The target for the last change is 22 December, and the limit is 28 December. **I do not expect all
of it to fit.** Section 5 gives an order in which you can stop anywhere.

## 2. What an editor will notice

**IR-18. Messages can be read.** Today a message is squeezed into a narrow column, and two messages lie on the same spot.
I measured it with the page's own styles, in Chromium, at three window sizes. A hint of 123 characters is 125 px wide and
308 px tall. With the change it is 640 px wide and 77 px tall, and the next one stands under it.

- Messages move to the top of the window, over the title bar, so they no longer cover the row you work on.
- A long one stays longer (up to 12 seconds). The same message twice gives one box.
- The four messages about a save that failed stay, as today, and now they have a close button. Today only a reload
  removes them.
- Pass 2 uses the same messages, so it gets the same change.

**IR-18, the change view.** "Sýna hvað breyttist" opens with the marked text. Today a second copy of the English and some
blank lines come first.

**IR-17. Ctrl+Z works after the format buttons and after a term from the lookup.** Today either one empties the box's
undo. A second press of the same button takes the code off again. And a looked-up term never goes into a closed box: today
it can, and the row then holds a change that nobody sees. With no open box, the term is copied instead.

**IR-11. A returned row says why.** Under the text stand who returned it, the reason, and the words you had proposed. A
button puts those words back in the box, so you correct them instead of typing them again.

**IR-19. The discussion window shows the text it is about:** the English, and the proposed text with its changes marked.
Today the words under discussion are on no screen in the unit.

**IR-14. You can see where you are.** Each row has a number. The title bar shows how many rows are done and whether
anything is unsaved. The filters and the term lookup stay in view in a thin line under it (about 45 px, an estimate).

**IR-15. A reload brings back the unit you were in.** Today it can open another unit, or the list. When you come back to a
unit, a button offers the row where you stopped. Nothing moves until you press it.

**IR-13. Formulas can be read.** Today the English shows only a code such as `[[MATH:4]]`. The formula now stands on a
line under the English text, beside its code. This helps in 2,960 rows. In 765 of them the only formula is a lone "×", so
short formulas share one line and equal ones are written once.

**IR-10. The glossary page ignores upper and lower case.** "Pressure" finds `pressure`, and the page shows which word it
answered for.

**IR-16. "Beita víðar" writes only in chapters you hold,** also for head editors. The question names the chapters. When
nothing can be written it says why, instead of "finnst hvergi annars staðar".

## 3. What stays, and what is not solved

- **IR-16 gives half of your ruling.** You wrote that the text "shows up as suggestion for later edits, referencing where
  it has already been applied". This step protects other people's chapters, but no suggestion appears there. The
  suggestion needs its own design, and it changes what an editor sees before editing.
- **IR-13 shows formulas, not pictures.** The server can give a picture for only 435 of the 1,113 rows with an alt text.
- **Words of three letters or fewer stay exact in the glossary** if you type them with a capital: "Gas" still gives no
  answer. That keeps `As` (the element) and `as` apart.
- "Nota þessa þýðingu", a restored draft and "Endurstilla" still cannot be undone with Ctrl+Z, because hand effort is
  measured from that text.
- If you send a returned row in again and then withdraw it, the reason is gone for you: it no longer shows on the row, and
  Heim stops listing the row when you send it in. That is so today. The database keeps both the words and the reason.
- The browser's Back button leaves the page, as today.

## 4. What the study sees

- **One new kind of record:** the button in IR-11, "the editor's own returned text". It counts as the editor's own work,
  not as machine help. Without it, the words typed in the first round would be counted again in the second. The
  protocol's list of item types gets one line, before it is frozen.
- **Fewer false records.** A term can no longer land in a closed box and be recorded there. Nobody but an admin can
  change another editor's starting text with "Beita víðar".
- Nothing else is recorded anew, and no recorded field changes meaning. Two lines go into the protocol: an item stays in
  the record after an undo, and a press on "Beita víðar" that writes nothing leaves no trace, as today.
- Formulas, messages and undo change how quickly the work goes. That is why none of this goes in between units.
- The B1 calibration has to pass again on `main` after the last change.

## 5. Order, work and where to stop

Estimates from reading the code, tests included. They can be wrong in both directions.

| Order | What                                                          | Work          | Why here                                                 |
| ----- | ------------------------------------------------------------- | ------------- | -------------------------------------------------------- |
| 1     | IR-18, messages                                               | half a day    | The first design's new message cannot be read without it |
| 2     | IR-16                                                         | 1 day         | Protects the study's data                                |
| 3     | IR-17, undo and the closed box                                | 1 day         | Protects text and the study's data                       |
| 4     | IR-11 with IR-19's window                                     | 1.5 to 2 days | Reviewing starts in the first unit                       |
| 5     | IR-14, row numbers and status in the title bar; IR-15, reload | 1 day         | Small and safe                                           |
| 6     | IR-10                                                         | half a day    | Small and alone                                          |
| 7     | IR-13                                                         | 1 day         |                                                          |
| 8     | IR-14, the line that stays; IR-15, the button                 | 1 day         | The most new behaviour                                   |
| 9     | IR-18, change view; IR-17, the second press                   | half a day    | The easiest to do without                                |

**Approaches.** (1) In this order, as four or five small branches, and stop when the date comes (recommended). (2) All of
it on one branch: one review, but nothing can be left out. (3) Only rows 1 to 4: what protects text, the data and the
reviewing. The rest waits until after the study.

The third design (the other pages, IR-21 to IR-30) comes after all nine rows, because Pass 1 comes first. It asks, as its
question 1, for three exceptions: IR-26 just before row 5 (IR-15), and IR-22 and IR-21 before rows 7 to 9.

## 6. For [USER]

**Questions.** My recommendation is yes to each, except where it says otherwise.

1. May the messages stand at the top, over the title bar?
2. May the change view lose its second copy of the English? The design you approved on 24 November puts it there. The
   same English stands in the row's left cell, in full once IR-07 is built.
3. IR-11: the reason and the button together, with the one new kind of record? If not both, I suggest leaving the row as
   it is. With the reason alone, people would copy their old words by hand, and the record would count them as new typing.
4. Should only the author see the reason for a return? And may those who can review a waiting row see the author's name
   and note on it?
5. "Opna aftur" on your own returned row erases the reason. May it go away there, once the new button exists?
6. **A small correction in someone else's text (your answer to IR-19). I recommend building it after the study.** It takes
   3 to 4 days in the most delicate code, and it changes what "complete" means in the protocol. Until then the reviewer
   writes the right word in the reason, and the author fixes it with the new button.
7. IR-16: is protecting the chapters enough for now, with the suggestion after the study? May a chapter that nobody holds
   be closed too? A head editor with no chapter then gets nothing from the button.
8. IR-13: may the formula stand under the text instead of inside the sentence? Inside it, the term marking can break it.

**Wording to approve.** Everything else reuses text that the pages show today.

| Where                                                       | Suggested text                                                                                                            |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| IR-11, on the returned row (all four are on Heim today)     | Hafnað af … / Spurning frá … / Athugasemd: / Frá …                                                                        |
| IR-11, the button (the repetition hint has the same one)    | Nota þessa þýðingu                                                                                                        |
| IR-14, the count, which also counts confirmed rows          | 12/202 bútar afgreiddir (today: breytt)                                                                                   |
| IR-15, the button                                           | Halda áfram við bút 61                                                                                                    |
| IR-16, the question                                         | Þessi texti birtist á 3 öðrum stað/stöðum (í köflum 3 og 5). Beita þýðingunni þar líka?                                   |
| IR-16, nothing written (only the parts that apply)          | Þessi texti birtist víðar en engu var breytt: 5 þegar með sömu þýðingu, 3 í köflum sem þú ritstýrir ekki, 2 þegar breytt. |
| IR-16, places the page cannot write in, in the same message | 2 sem ekki er hægt að breyta                                                                                              |

## 7. For the builder

Read from the code at `d966748d0`. Two readers traced each card, and the second tried to refute the first. Their full
texts, the two trials and their scripts are kept off-repo
(`~/.cache/namsbokasafn-audit/2026-12-13-interface-design-2/`).

1. **IR-18, messages.** The cause: the frame has a `transform`, and each notice inside it is `position: fixed`. The frame's
   position is written in `saveRetry.js`, so it is changed there: across the whole window, no transform, above the
   two-tabs banner (`z-index` 9999). The notices become ordinary blocks, under `#toast-container .toast` only. Frame and
   notices let clicks through, except the close button. `role="status"` with `aria-atomic="false"`. A two-line notice is
   77 px, about 20 px more than the title bar.
2. **IR-16.** A named helper in `userService.js`, called by `chapterWriter` in place of `canWriteChapter`, which stays as
   it is. It reverses G1.13 §6.3 for head editors, so that design gets a dated amendment, and both guides a line.
   `opening-unrecorded.spec.js` matches the whole question and would go blind: match the fixed part.
3. **IR-17.** One helper that puts characters in place of a stretch, with the browser's own insert command, and falls back
   to today's way if the text is not what it should be. It is not IR-05's helper for whole texts. The lookup inserts only
   when its box is in an open pane and has the focus. The rule for the second press is a small function in
   `marker-integrity.js`, tested alone.
4. **IR-11 and IR-19.** One block, used in the row and in the window. It shows only when the newest edit is returned and
   the row has no active acceptance. It uses `seg.is`, never a seventh `baselineTextFor(seg, latestEdit)`. The button
   copies `insertRepetition` whole, through IR-05's helper, without the class `.btn-edit`. The new item type goes in on
   both sides in one commit, because the client throws on an unknown type and the server drops one. The window needs a
   height limit of its own, or a long text pushes the reply box away.
5. **IR-14.** The status element stands beside `#topbar-title`, not in it. The filter line is sticky only in windows of at
   least 1024 × 600 px, and the scroll padding grows with it in the same rule. The row number is the place in the whole
   unit, so it keeps its gaps under a filter. `renderProgress` rounds before it compares, so in a long unit the bar turns
   green one row too early today: compare the two counts instead.
6. **IR-15.** `history.replaceState`, only after the unit has loaded, never in `leaveModule`, and in a `try` of its own. It
   drops `segment` and `view` when the unit changes. The offered row is never a scroll position. What it is, is question 4 of
   [the third design](2026-12-13-other-pages-design.md): the first unhandled row after the reader's own last work in the
   unit, read from the edits and confirmations that the unit's answer already carries, so that nothing is stored. A row
   that "Beita víðar" wrote (origin `propagation`) does not count as own work.
7. **IR-13.** The browser's own MathML, from the equations that the unit's answer already carries. Only the 22 element
   types the book uses, with known attributes; anything else leaves the code. Paired by number, never by position. In the
   trial Chromium drew all 5,644 formulas, but **not the line through cancelled units** (`menclose`, 22 places in rows),
   and the formula then says something else. One CSS rule draws it. `columnalign` is ignored too and needs its own rule. 91
   of the 3,979 formulas in rows are wider than the column: they scroll in their own box, which must take the focus.
8. **IR-10.** In `lookup()` only: the typed word first, then the one stored spelling that `matchKey` treats as the same.
   The answer names the spelling, and every dialog and write uses it. The resolver, the MT export and the editor's term
   prompts are not touched.

Every test is written first and seen to fail. The formula test runs over all 5,644, appendices included.

**Found on the way, not part of this design:**

- **The preface cannot be opened in the editor** (the server refuses chapter 0), but the protocol counts it among the
  study's 134 units. So at most 133 can be completed. The protocol needs a sentence about it before it is frozen, or the
  editor has to open it.
- Answers to a reviewer's question are shown nowhere but in the unit (IR-19's second half). They go into the third design,
  with IR-21 and IR-25, because all three change the same list on Heim.
