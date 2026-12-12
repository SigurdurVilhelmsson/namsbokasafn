# Fold the figure-text panel in the Pass 1 editor to one line (R-22)

> 🧊 **APPROVED by [USER] 2026-12-12** ("I approve the figure-panel fold design, with the headings "Þýddar myndir (13)"
> and "Myndatexti til yfirlestrar (13)". Build it test-first on fix/pass1-figure-panel-fold; don't push."). Frozen from
> that date: this is the design record (evidence, never status). Status lives in the register
> (`docs/plans/2026-07-21-post-item17-followup-campaign.md`).

## 1. Intent

The panel "Myndatexti til yfirlestrar" stands above the segment rows and pushes them several screens down. Measured on
2026-12-12 with every picture loaded (local server, 1440 × 900, the §C267 fix in place):

| Unit | Figures | First row, head editor | Without the panel |
|---|---|---|---|
| ch03 m68700 | 13 | 7,290 px | 927 px |
| ch01 m68664 | 2 | 4,675 px | 994 px |
| ch05 m68724 | 5 | 3,910 px | 994 px |

- **The editors cannot use it.** Figure review on chemistry is closed to everyone but admins (R-22,
  `server/lib/heldBookWrites.js`). The server refuses each save, approval and flag (423, measured as head editor), while
  the panel still offers them: 143 fields and buttons on m68700.
- **The rows jump.** They are drawn first, then pushed off the screen within about two seconds, when the figures arrive.
- **The study counts it.** The B1 time measurement counts activity anywhere on the page (code read), so scrolling past
  the figures counts as editing time.
- **It is the only place in the editor that shows the translated figures.** The preview's pictures answer 404, on
  production too. So the panel is folded, not removed.

**Ruled by [USER], 2026-12-12:** "Option C for the figure panel: fold it to one line, read-only while figure review is
closed." It goes live before the B1 freeze, in the same deploy as the §C267 fix.

## 2. What an editor sees

Folded, which is how every unit opens:

    ▶ Þýddar myndir (13)

Opened with a click, or with Enter or Space, while figure review is closed to the reader:

    ▼ Þýddar myndir (13)
      CNX_Chem_03_01_aspirin
      [ the picture ]
      Element                      Frumefni
      Quantity                     Fjöldi
      Average atomic mass (amu)    Meðalatómmassi (amu)

1. **The fold** looks like "Litaskýring flokka" just above it. It is folded again when another unit opens. A save inside
   it does not fold it.
2. **Read-only while review is closed to this reader.** Each figure shows its name, its picture and its labels, the
   English beside the Icelandic, as plain text. A line break in a label, which the panel writes as "|", is shown as a
   space. No fields, no buttons, no review state, no suggestions or warnings: those belong to a review that cannot be
   done.
3. **Admins, and any book whose figure review is open,** get today's panel inside the fold, unchanged. An admin who
   previews another role sees what that role sees.
4. **Unsaved figure text is never hidden.** If the page restores text that was typed and not saved, the fold opens by
   itself. While review is closed to the reader, stored text is neither shown nor deleted; it expires after its usual
   seven days.
5. **The rows never move because of this line.** Its space is kept free from the moment the unit opens, and stays empty
   in a unit with no translated figures (45 of the 148 chemistry units asked). Why it matters: the line is about 45 px
   high, and "Breyta" stands 36 px below "Staðfesta upphafstexta". A line arriving a second late would turn a click on
   "Breyta" into an acceptance, which the study records.

## 3. Wording, for [USER] to approve

| | Suggested | Alternative |
|---|---|---|
| **Review closed to the reader** | **Þýddar myndir (13)** | Myndir með þýddum texta (13) |
| **Review open, and for admins** | **Myndatexti til yfirlestrar (13)**, today's heading plus the number | |

"Þýddar myndir" is short and matches what each picture is already called for screen readers
("Þýdd mynd: …"). Today's heading asks for a
review, which is wrong while review is closed. The number counts the unit's figures that have translated text; a figure
with no text in it is not listed, as today. There is no other new text.

## 4. How

- **One rule for both sides.** `server/lib/heldBookWrites.js` already refuses the saves. The same rule, as a function,
  also tells the page which roles are refused: `GET …/figures` carries `readOnlyFor`, a list of roles, empty when review
  is open. The page has no list of books or roles of its own, so what it shows and what the server accepts cannot
  disagree.
- **Files:** `server/lib/heldBookWrites.js`, `server/routes/segment-editor.js` (the one GET),
  `server/views/segment-editor.html` (the fold and its styles), `server/public/js/segment-editor.js`, and tests.
- **The pictures load only when the fold is opened.**

## 5. What does not change

- R-22: this does not reopen figure review, and changes no save, approval or flag.
- The figure files, the Pass 2 editor, the preview, and what the study records.

## 6. Approaches considered

- **A. Hide the panel while review is closed.** Smallest, but editors lose their only view of the figures, and the long
  panel would return if review reopens during the study.
- **B. Fold it for everyone, with its fields.** Editors could still type text they cannot save.
- **C. Fold it, read-only while closed (chosen by [USER]).**
- **Each figure beside its own caption row.** Better for the work, but several days, and it changes the page the study
  measures. Not before the study.

## 7. Tests, written first

Each must fail on today's code for the right reason.

1. **Server:** `readOnlyFor` names every role but admin for chemistry, and is empty for a book whose review is open. For
   every role, it agrees with what the save routes answer.
2. **Folded:** a unit opens folded, with the right heading and number, and asks for no picture until it is opened.
3. **Read-only,** on the real chemistry unit as head editor: pictures and labels are there; no field, no button, no
   review state and no warning. Control: the same unit as admin has them.
4. **No jump:** with the figures' answer held back, the first row stands in the same place before and after it arrives;
   the same in a unit without figures.
5. **Unsaved text:** a restored figure draft opens the fold. While review is closed, the stored draft is still there
   after the page has been open past its next draft save.
6. **After a save** in an open review the fold stays open, and opening another unit folds it.
7. The existing figure tests open the fold first and are otherwise unchanged.

Then each part of the change is broken on purpose, to see a test fail. The unit suite, the browser suite with the B1
calibration, lint, the format check and a review run before it is called done.

## 8. Expected result

The first row at about 975 px for a head editor on m68700 and about 1,040 px on the other two; about 700 px for an
editor. These come from folding the panel in the live page, not from the built change.

What then stands above the rows for a head editor is still about one screen of other panels. That belongs to the wider
interface review, not here.

## 9. Order

Approval, build and review on the local branch `fix/pass1-figure-panel-fold`; a push and a PR on [USER]'s word, beside
the §C267 fix; both merged; the calibration passing on `main` with both in; [USER]'s deploy, by 19 December; then the
stopwatch re-run at that commit, and the freeze PR. Effort: 1 to 1.5 days.

## 10. As built: what the review of the code added (2026-12-12)

Four additions, none of them a new choice:

- **The panel follows the role preview while a unit is open**, both ways. As first built it changed only when the unit
  was opened again, against §2.
- **Text typed into a figure field outlives every rebuild of the panel.** It is stored before the cards are cleared, and
  restored when the fields come back. As first built, a save under a preview dropped the newest text. The same change
  ends an older loss: text typed less than five seconds before the unit loaded again.
- **An answer asked for under the role no longer previewed is not drawn.**
- **`readOnlyFor` names what the figure-review hold refuses, and not every refusal** (§4 says the page and the server
  cannot disagree). A book closed to editing altogether is refused before that hold, so its list is empty and its fields
  show, as before this change. Only the test fixture is such a book with figure text today.

Seen and left as it was: with the fold open, a full reload of the unit puts a reader of the first rows several thousand
pixels away, because the cards are cleared and drawn again. Before the fold it happened to everyone.
