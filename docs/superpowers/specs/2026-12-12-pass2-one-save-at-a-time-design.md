# Pass 2: one save at a time, and a retry sends the text as it is now

> **Approved 2026-12-12: option A.** [USER]: "Option A for the Pass 2 guard: one save at a time. Yes, a failed save ends
> when the person leaves the unit and says yes, and fix faults 1 and 2 on the same branch." This is the design record;
> status lives in the register. It replaces the approach of `427f498b4` and `5f3426214`. It merges before the B1 freeze,
> after Pass 1's changes ([USER], 2026-12-12; until that ruling it was to merge after the freeze PR).
>
> Passages marked **(build)** were added while it was built, the same day. They are Claude's, for [USER] to check.

## The problem

The Pass 2 page has three ways to save: a row's button, "Vista allt" and the autosave. Each has its own place in a retry
queue (`saveRetry.js`). When a save fails, the queue keeps **a copy of that request** and sends the copy again after 1, 2
and 4 seconds, whatever has been typed or saved since. Nothing puts the copies and the new saves in order.

So an older text can land after a newer one. Two rounds of fixes have each closed some orderings, and the review of each
found others. The second review (three reviewers, each finding checked by a second reader who tried to refute it)
confirmed 25 findings, about 17 of them distinct. Most come from this one cause.

**Pass 1 does not have the fault.** It uses the same queue, but each of its saves names the text it started from, and the
server refuses one that no longer fits (`STALE_DISPLAYED`, `UNSEEN_EDIT`). The Pass 2 routes have only the file's time,
which a unit with no localized file does not have, and which the review tier does not move.

## Three ways to do it

|                                                    | What changes                                                                                                                            | For                                                                                                                        | Against                                                                                                                                  |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **A. The page orders its own saves** (recommended) | One save on its way per unit. A failed save is tried again by the page, with the text the rows hold then. Pass 2 stops using the queue. | Removes the cause: no copy of an old request exists. Only `localization-editor.js` changes. Less code than today's branch. | A failed save is no longer sent after the unit is left (below).                                                                          |
| B. The server refuses the older text, as in Pass 1 | Each save names the text it started from, per segment. Two routes, the review tier and the page change.                                 | Also covers one person with the unit open in two tabs, and two people in a unit with no localized file.                    | The largest. A refused save needs a new message, and the page must give the text back to its row, as Pass 1 does.                        |
| C. Two more patches to the queue                   | A new save cancels the queued one before it is sent, and a replaced copy's answer still reaches the page.                               | Smallest.                                                                                                                  | `saveRetry.js` is also Pass 1's. The orderings between two different ways to save stay open, and so does the unit that was opened again. |

A does not stand in the way of B later.

## How A works

1. **One at a time, per unit.** A save waits for the one before it. It is put together when its turn comes, with the file
   time known then. A row whose save is waiting says "Vistar…", as now.
2. **A failed save is tried again** after 1, 2 and 4 seconds. Only the rows whose save failed are sent, and with the text
   they hold then. After that the 60-second autosave goes on trying, as it does today.
3. **Opening a unit waits for its own last save,** so the page never shows a text older than what is about to be written.
   Opening another unit does not wait.
4. **A conflict stops the saves that are waiting.** Their text stays unsaved, and the question is asked once.
5. The messages are the ones the page shows today. No new wording.
6. **(build) A version restore, an approval and a rejection stand in the same line,** because they change the unit too.
   Their buttons are off while they wait. An approval or a rejection is sent only if the edit still holds the text that
   the list showed; a save before it in the line can have changed it. If it does not, the list is drawn again with the
   text it holds now, and nothing is approved or rejected.

**What an editor can notice**

- Two rows saved right after each other no longer give "breytt af öðrum notanda". Today they can, with nobody else there.
- **A failed save ends when the unit is left.** "Til baka" asks about unsaved changes, as today, and a yes means the text
  is dropped. Today the copy can still land after that yes. If the tab is closed, the text is a draft and is offered the
  next time the unit is opened, as today. Today the copy is also sent from the next page the person opens within an hour.
- A slow answer holds back the next save of the same unit, not only of the same row.
- **(build) While a failed save is tried again, the rest of the unit waits too:** about 7 seconds if every try fails. That
  holds for another row's save, "Vista allt", an approval and a version restore. Today they go out at once.
- **(build) "Til baka" also asks when a row is being saved as it is,** with no text changed. Such a row is not counted as
  an unsaved change, so today nothing asks, and the save would end without a word.
- **(build) After a server error (a 5xx answer) there is no alert box any more,** only the toast "Vista mistókst — reyni
  aftur..." and "Villa!". Today the alert says the same as the toast.
- **(build) A save that fails only after its unit was left** is told in a toast with the unit's name and the approved
  sentence "Vista mistókst. Vinsamlegast reyndu aftur." A conflict that comes as late is told the same way, with the
  server's own sentence.
- **(build) A row saved while an approval or a rejection is on its way is not sent by that press.** The unit is loaded
  again, and the text is offered as a draft.
- **(build) A version restore drops the text that was unsaved when the person agreed to it,** as today. Text typed after
  that is kept and offered as a draft; today it is lost.
- **(build) The list of versions closes when its unit is left.** Today it stays open and would restore the next unit.

**What A does not change:** two tabs or two people in a unit with no localized file; a save the server wrote but whose
answer was lost, which can still bring a conflict question about one's own save.

**(build) Two more cases of the same kind.** After a version restore or an approval, the unit is loaded again. If that
load fails, the page says so once and the old rows stay. The next save is then refused with the conflict question, and
nothing is written over. And a save that the old page put in the browser's retry queue just before the deploy is still
sent by the next page, for up to an hour.

## Faults the review found that are older than this work

They are in the Pass 2 page on `main`, and separate from the choice above. Faults 1 and 2 are fixed on the same branch
([USER], 2026-12-12). The others are not.

1. **A conflict reload can lose unsaved text.** The page promises to keep it as a draft. If the filter is anything but
   "Allar", the rows are not drawn, so the draft is not put back, and it is then deleted. The same loss happens if the
   person types, leaves, or the load fails, while that reload is under way.
2. **A version restore that is answered after another unit was opened** empties that unit's unsaved text.
3. **With the review tier on,** a category picked after the save is never sent, and the page says everything is saved.
   **(build)** One picked while the save is on its way now goes with the next save. One picked after the answer still
   does not.
4. **A save refused after its unit was left** is told with the server's sentence, which does not say that the text was not
   saved. A clearer one needs wording.

**(build) Found later, by the reviews of the build.** Each was reproduced on `main`'s page as well. None is fixed here.

Those that can lose text:

5. **Staying on the page after the browser's "leave the page?" question** stops the autosave and the draft timer. If the
   browser then crashes, what was typed since is gone.
6. **Choosing another chapter or book while a unit loads** lets the unit open all the same, and its drafts are stored
   under the wrong chapter, where they are never offered.
7. **"Vista allt" and the autosave do not notice a segment the unit no longer has** (its English was extracted again while
   the unit was open). The server answers that all is saved, and the text is nowhere. A row's own button is refused.
8. **With the browser's storage full,** the reload after a conflict cannot store the draft, and the unsaved text is lost.
   A toast says that the storage is full.

Those that block work or say something wrong:

9. **After "Til baka", and after a unit that could not be opened, the list of units stays on "Hleður einingu..."** until
   another chapter is chosen.
10. **One row over 10,000 characters** stops the autosave of every other row in the unit, without a word.
11. **The autosave does not ask who is signed in.** If someone else signs in in another tab, text typed before that is
    saved in the new person's name.
12. **A list of held edits or of versions that arrives late** is drawn in the unit opened after the one it belongs to.
13. **Escape asks the question about unsaved changes twice.**

## Tests

- Every test ends with the same check: **if the page says saved, the server holds that text.** One test on the branch
  pinned the opposite (a unit opened again keeps the old text as saved); it went. The tests are in
  `server/e2e/localization-save-overlap.spec.js`.
- The random runs are kept off-repo (`~/.cache/namsbokasafn-audit/2026-12-12-c218-guard-review/`) with their counts for
  `main`, the two replaced commits and the build. A is done when they find no lost text, no older text over a newer one,
  and no conflict without another person, apart from the cases named under "What A does not change".

## [USER]'s answers, 2026-12-12

1. A, B or C? **A.**
2. If A: is it right that a failed save ends when the person leaves the unit and says yes to the question? **Yes.**
3. Faults 1 and 2 on the same branch? **Yes.**
