# 2026-12-12: [USER]'s display-case rulings, and the checks behind the fixes

On 2026-12-12 [USER] ruled on 103 cases on a private page, "Display cases to rule on": chemistry pictures and pages
whose release version showed a fault that the live page does not have. The rule behind it is [USER]'s of 10
December: "a case the live page lacks is fixed or accepted in writing before the sync, and one live already shows
holds nothing back". 99 cases were ruled fix, 4 accept. Later that day [USER] ruled on the 57 faults that looking at the
pictures had turned up: five to fix, and the other 52 accepted as they are. [USER] then also accepted what the look at
those five had found (§4).

The fixes are on the branch `fix/chem-display-rulings-2026-12-12`, cut from `c89d2f6ee`. This folder holds the
rulings and the checks. Status and what is still open: the campaign register's 2026-12-12 ⏭ entry for the display
cases. The drawing tool's side: figure register ㉓ (`experiments/figure-text-translation/REGISTER.md`).

| Section | What it holds |
|---|---|
| §1 `rulings.json`, `words/` | each case as the page showed it, with the ruling, and every label value changed |
| §2 `identity/` | the changed drawing code draws the committed pictures unchanged |
| §3 `render-check/` | the pages changed as predicted |
| §4 `eye-check/` | all 153 redrawn pictures compared with live and with OpenStax, every reported fault re-checked |
| §5 `website-checks/` | five runs of the website's checks, their one failure, its cause, and the fixed pages |
| §6 `prod-check/` | two count-only checks for [USER] to run on production before the merge |

Nothing was bought: 0 ISK. Claude Code agents did the two passes of §4 and its second look; no other check called a model.

**Redactions.** In the copied scripts, `<repo>`, `<vefur>` and `<path>` stand for local checkouts and files. Of the
agents' work in §4 only the structured fields are kept, not their text. `rulings.json` leaves out the page's
address, its versions and the time stamps of the single answers.

## 1. `rulings.json` and `words/`: what was ruled

- **`rulings.json`** holds the 103 cases: the page's title, place, reason, proposed fix and proposed words, the
  ruling, and whether it was given on the case or on its group ("accept the recommendations in this group"). [USER]
  accepted the recommendation in every case and saved no note and no other wording.
- **`words/values.tsv`** lists the 336 label values changed, in 149 figures, with the value before and after (`\n` is
  a line break). Of the 334 made for the page's cases, 301 were the page's words, 7 its words with a line break added,
  18 changed only a line break and 4 restored a line layout; the fuel cell's line break came after §4. The five
  pictures ruled on later added a line break to a ruled word (4.3's *Hlutfallaþáttur*) and to two labels no case had
  named (`fault 52`, `fault 85`). The values are the API's or
  earlier rulings' before, and [USER]'s rulings after; `books/efnafraedi-2e/figure-label-status.json` records them as
  provisional.
  - **4 were not on the page.** They carry a case's reason, or a sister row's word, over to another label of the same
    picture: "Geisli:", "Radíumuppspretta α-einda" and "Flestar α-eindir fara beint í gegnum þynnuna" in
    `02_02_Rutherford`, and "Annað óblandað p-svigrúm" in `08_03_spC`. The PR names them for [USER].
- The page's rows name some words once for several pictures. Where a picture's own label differs from the row in
  grammar or layout, the value follows the picture.

## 2. `identity/`: the changed code draws the old pictures unchanged

`harness.py` prepares and composes a figure outside the repo. Run on all 447 figures that have a label file, with
the label values of `c89d2f6ee`, the changed code (its new tables empty) gives the committed picture byte for byte
for 446 (`identity.txt`). The 447th, `CNX_Chem_03_01_brain-ec0b`, differs because the bench leaves out the
soft-mask repair that `figure-run.js` makes after composing. The old code gives the same bytes as the new one there.

So the 153 changed pictures changed because their words or their table entries did. The changed pictures under
`media/` are exactly the 153 named figures and the two retired copies (`image-mapping.json` loses the two retired rows).

After the review of the branch two refusals were added to the drawing code and one to the placement table. The 33
figures with a placement, a drawing edit or one of the two new pins were then redrawn with `figure-run.js`: every copy and
every label file came out byte for byte as committed. The five pictures of §4's last part were changed after that, through
the label files and the tables only.

## 3. `render-check/`: the pages changed as predicted

`predict.py` reads only the pages of `c89d2f6ee` and the pictures on the branch, and works out which image tags
should change, and to what size. `compare.py` then compares the rendered pages with it, by value. The final run
(`prediction.json`, `compare.txt`):

- 50 pages and 153 published pictures change; nothing is added or removed.
- 178 declared heights change, all as predicted: 175 by 1 or 2 px, because a height is now worked out from the
  drawing's unrounded size; 3 because the figure (MassSpec, Hlevels, and 4.3's second mole-ratio chart) is now made
  from another drawing.
- 2 figures show OpenStax's own picture. One of them, Figure 6.21, loses its review mark with it.
- 3 double glosses are gone, 2 in section 14.1 and 1 in section 19.2.
- All 701 published translated pictures that have a `media/` source equal it, and no page holds a raw `[[`.

**What the first comparison found.** It was run twice. The first time, three tags did not match. For MassSpec and
Hlevels the predictor was wrong: it assumed the old declared width stays, but the renderer takes a new drawing's
own size. For section 20.4's amide1 the code was wrong: the height is exactly 212.5 px, and dividing before
multiplying made it 212 instead of 213. That was fixed test-first. The predictor was corrected after that first
comparison, so the final match is not blind on those three tags.

For the five pictures ruled on later, both scripts were run again on the rendered pages of chapters 4, 10, 11, 18 and 21.
One more tag changes, the mole-ratio chart's in section 4.3 (424 px high before, 136 now), and nothing else.

After the review of the branch, two small changes to the page code (a gloss for a term that holds a comma or a
parenthesis, and exact halves in point sizes) were checked the same way: the whole book was injected and rendered again,
and no file changed.

**Blind spot.** It answers *did only the predicted things change*, not *is this right*. A picture inside a figure still
rounds its two sides separately: 12 of the 701 are declared more than half a pixel off, as before.

## 4. `eye-check/`: the pictures, looked at

Five agents looked at the 153 redrawn pictures on sheets with the live copy, the new copy and OpenStax's picture side by
side, checked each against its ruling, and reported every fault they saw. Four other agents re-checked every report
on the enlarged pictures.

- **`cases.tsv`**: 157 checks of a ruling on a picture. 155 are met. The other two, `tables` on
  `CNX_Chem_01_03_PeriodicPU` and `CNX_Chem_19_01_PeriodicEConfig`, are marked "partly" because the ruled *tennessín* is
  not on those pictures: their drawings have the old temporary names for elements 113, 115, 117 and 118. Live's have
  them too.
- **`faults.tsv`**: 115 reports, 24 of them not confirmed. Of the 91 confirmed:
  - 26 are on the live copy as well, so by [USER]'s rule they hold nothing back;
  - 8 came from this branch's own words or placements, and are fixed on the branch (the fuel cell's label, "Fast
    efni" in three tables, Exposure1's line spacing, the edge of "Sýnilegt ljós", and the electron source label). The
    same legend fix was made in the fourth table;
  - 57 were open when the look was done. None was a case on the ruling page. [USER] ruled on them later that day (below).
    - 50 were in the release before this branch. The re-check rates 5 of them as something a reader would notice:
      `04_03_moleratio2_img`, `10_07_XRyDiff2`, `11_04_LabDistill`, `18_02_DownsCell` and `21_01_BindEnergy`.
    - 7 come from this branch's own words or placements, in 6 figures: a label is set smaller than its neighbours
      (`01_04_Volume`, `01_05_SigDigits5_img`, `12_07_CatReCoDig`, `17_05_FuelCell`), stands off centre (`01_04_Volume`),
      touches a fibre's end (`03_01_exocytosis-88f6`) or takes a third line (`21_06_Exposure2`). 3 are minor and 4
      trivial.
    - Over all 57: 5 a reader would notice, 30 minor, 22 trivial.

**The ruling on the 57,** [USER], 2026-12-12: "Yes, add the fixes for the five noticeable pictures (18.2 Downs cell, 11.4 distillation, 21.1 binding energy, Figure 10.66, 4.3 mole-ratio chart) to PR #990, and I accept the other 52 faults as they are. Record both in the register and update the dashboard to match. Leave the merge to me."

- **The five are fixed on the branch.** *Spennugjafi* (`18_02_DownsCell`) and *Söfnunarkolba* (`11_04_LabDistill`) break
  in two lines, as live's do. *Kjarnasamruni* (`21_01_BindEnergy`) starts right of the curve, and the white box behind it
  is widened. In `10_07_XRyDiff2` *Röntgengeislagjafi* has the source's size again, and the label beside it moves 20 pt
  right. `04_03_moleratio2_img` is drawn from another source file (next point).
- ⚠️ **4.3's chart now has paler lines.** The file it was drawn from has a page more than three times as tall as the
  published picture, and the tools cannot crop a drawing. The other file OpenStax supplied, in the tree this tool calls
  `first-edition` (it is the main delivery of Chemistry 2e), is cropped as published. But it is the drawing from before
  OpenStax's contrast revision: its lines are rgb 128,129,132, as live's are, and the published picture's are 88,87,92.
  Against the blue ground that is a contrast of about 3 to 1 instead of more than 5 to 1. The text is not affected. The
  selected tree normally wins over the main delivery ([USER], 2026-09-04), so this figure is an exception to that ruling,
  which [USER] accepted (below).
- **The other 52 are accepted as they are:** 30 minor and 22 trivial, 45 from before this branch and 7 from its own words
  or placements. `faults.tsv` names each one.
- **A second look** (`five-second-look.tsv`): two other agents looked at the five new pictures, and a third re-checked
  each report. Four of the faults were gone. In `10_07_XRyDiff2` the two labels still stood close, so the right one was
  moved another 4 pt, and a fresh agent judged the final picture: clearly two labels, with the gap live has (36 px
  against 35, at 1200 px wide).
- **Five trivial points that the ruling on the 57 did not cover,** because nobody had reported them before. Live does not have
  them. *Sýnisblanda* in `11_04_LabDistill` stands a little below the end of its pointer. The two process names in
  `21_01_BindEnergy` are set smaller than the axis numbers. In `10_07_XRyDiff2` the pointer to *Geislasafnari* meets the
  label's start instead of its middle (from the move), the one to *Kristallað efni* starts right of the second word, and
  the frame of the green square lies on the picture's edge.
- **The ruling on those and on 4.3's lines,** [USER], 2026-12-12: "Yes, I accept the five trivial points in 11.4, 21.1 and Figure 10.66 as they are, and the paler lines in the 4.3 chart as an exception to my 4 September ruling. Record both in the register on PR #990 and update the dashboard to match. Leave the merge to me."

The outcome column is Claude's; "live has it" and the severity are the re-checkers'. For "there before", Claude compared
the picture of `c89d2f6ee` with the new one where the fault touches a label this branch changed, and for the five; the
other open faults touch no label it changed. After the fixes, Claude looked
at the eight pictures redrawn again; the agents did not.

**Blind spot.** These are the figures this branch redraws. The other translated pictures were not looked at here.

## 5. `website-checks/`: five runs, one failure, its cause

On 2026-12-12 [USER] asked for the website's checks on vefur's `main` and on its four open release PRs, against
efni's `main` of that day. Each run copies efni's content in and runs the browser tests on it.

- **`five-runs.tsv`**: all five failed, on the same single test, in all three tries: "the page count does not
  change while a page is read". The security and the lint-and-test jobs passed in all five. `ci-extract.txt` holds
  the lines of the browser-test logs that show the failure and the totals; the other two jobs' results were read from
  the runs' pages.
- **What the test saw:** in section 20.1, page 8 of 13 became page 8 of 14 while it was read.
- **The cause** is content, not the reader. `CNX_Chem_20_01_LineStruct8_img` was declared 195 × 76 px, and its drawing
  is 195 × 76.67, so the page got longer when the picture loaded. Section 20.1 stands exactly at the edge where
  that costs a page. Tested by intervention in a private preview: with that one height set to 77, or to the exact
  76.67, the count stays; with the tag rewritten unchanged, it still moves.
- **`walkall.mjs`** reads every section that has pictures, page by page, as the test does. On the old pages, with vefur
  `main`'s reader, 20.1 is the only one of 132 sections whose count moves (`walk-old-pages.json`). On the
  fixed pages, with the release's reader, none does (`walk-new-pages.json`, 2,614 pages read).
- **`pagecount.mjs`** reads one section with longer waits. With the release's reader it shows 20.1's count moving on
  the old pages and not on the fixed ones.

A first walk of the fixed pages was thrown away: the preview server had stopped after 14 sections. The walk reports
sections it could not open, and the kept files hold none.

The first pictures redrawn after §4 came after the walk. No page's HTML changed with them, and their sizes did not. The
five ruled on later do change a page, so the 38 sections with pictures in their chapters (4, 10, 11, 18, 21) were read
again, with the release's reader: no count moves (`walk-five-chapters.json`, 818 pages read). Two earlier tries were
thrown away, because the preview still served an old page or cut a picture short; the kept one was started after all six
changed files were fetched and found equal to the committed ones. The last change to `10_07_XRyDiff2` came after it and
moves one label only.

**Blind spot.** The walks ran at 1280 × 720 in Chromium, in a private preview. The website's own checks have not yet
run on these pages: they read efni's `main`.

## 6. `prod-check/`: before the merge

Two commands for [USER], to run on production shortly before the merge. They work from any folder, write nothing and
fetch nothing, and print counts and file names only: no row, text or name of a person.

**`figures-155.cmd`** counts the rows that production's two figure review tables hold for the 155 figures this branch
redraws or retires. The list matches the branch's pictures and label files one for one.

- Expected: `names` 155, and `these_155` 0 in both tables. Above 0 means that somebody has reviewed or edited one of these
  figures in the editor, and that has to be looked at before the merge.
- The zeros count only if `db_file` is production's `sessions.db` **and** `figure_review` has an `all` of at least 1.
  Production held one such row when [USER] counted them on 2026-12-12, for another check; the one label file marked
  `flagged` on `main` is that of `CNX_Chem_03_02_argon_img-9025`, which this branch does not touch.
- ⚠️ `registered_books` proves nothing: a new, empty database reports the same 6.
- It matches a figure by the start of its name, so it can count one too many but not miss one.

**`figure-text-git.cmd`** counts uncommitted files and unpushed commits in the five places under `books/efnafraedi-2e/`
that this branch changes: `figure-text`, `figure-label-status.json`, `media`, `03-translated/mt-preview` and
`05-publication/mt-preview`.

- Expected: five lines, with every `uncommitted` and `unpushed` 0.
- The zeros count only beside a `tracked` above 0. At `main`'s `6ed93f88d` the five are 447, 1, 706, 297 and 2504.
- An `uncommitted` above 0 in `figure-text`, `03-translated` or `05-publication` is probably work from the editor that the
  next content backup commits. The backup does not commit `media` or `figure-label-status.json`.

**Corrected on 2026-12-12.** The first version of the second command read a path relative to the current folder. Run from
`server/`, it printed 0 and 0 beside a warning, without having looked at any file. It also covered `figure-text` only.

**Tested** in a throwaway clone at `c89d2f6ee` with a database built by the server's own migrations:

| State | Result |
|---|---|
| new database, no rows | `these_155` 0 and 0, `all` 0 and 0, `registered_books` 6 |
| one review of a figure not on the list | `these_155` 0 and 0, `all` 1 and 0 |
| then one review and one block edit of figures on it | `these_155` 1 and 1, `all` 2 and 1 |
| no database, or no repo at that path | an error and no counts |
| clean clone, run from `server/` | five lines with the `tracked` counts above, and zeros |
| one label file changed; then committed, with a new page beside it | `uncommitted` 1; then `unpushed` 1 and, for the page, `uncommitted` 1 |
| no repo at that path, second command | `fatal:`, `tracked` 0 and a blank `unpushed` |
| the first version of the second command, from `server/`, with those changes in place | 0 and 0 |
