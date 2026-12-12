# Pass 2: one save at a time, and a retry sends the text as it is now

> **Proposed 2026-12-12. Not approved, nothing in it is built.** Status lives in the register. It replaces the approach
> of `427f498b4` and `5f3426214` on `fix/c218-pass2-save-in-flight`, which stay on that local branch until [USER]
> chooses. Whatever is chosen merges before the B1 freeze, after Pass 1's changes ([USER], 2026-12-12; until that ruling
> it was to merge after the freeze PR).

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

**What an editor can notice**

- Two rows saved right after each other no longer give "breytt af öðrum notanda". Today they can, with nobody else there.
- **A failed save ends when the unit is left.** "Til baka" asks about unsaved changes, as today, and a yes means the text
  is dropped. Today the copy can still land after that yes. If the tab is closed, the text is a draft and is offered the
  next time the unit is opened, as today. Today the copy is also sent from the next page the person opens within an hour.
- A slow answer holds back the next save of the same unit, not only of the same row.

**What A does not change:** two tabs or two people in a unit with no localized file; a save the server wrote but whose
answer was lost, which can still bring a conflict question about one's own save.

## Faults the review found that are older than this work

They are in the Pass 2 page on `main`. They are separate from the choice above, and none is fixed here.

1. **A conflict reload can lose unsaved text.** The page promises to keep it as a draft. If the filter is anything but
   "Allar", the rows are not drawn, so the draft is not put back, and it is then deleted. The same loss happens if the
   person types, leaves, or the load fails, while that reload is under way.
2. **A version restore that is answered after another unit was opened** empties that unit's unsaved text.
3. **With the review tier on,** a category picked after the save is never sent, and the page says everything is saved.
4. **A save refused after its unit was left** is told with the server's sentence, which does not say that the text was not
   saved. A clearer one needs wording.

I suggest fixing 1 and 2 on the same branch as A, because they lose text, and leaving 3 and 4 for later.

## Tests

- Every test ends with the same check: **if the page says saved, the server holds that text.** One test on the branch
  today pins the opposite (a unit opened again keeps the old text as saved); it goes.
- The reviewers' random runs are kept off-repo (`~/.cache/namsbokasafn-audit/2026-12-12-c218-guard-review/`) with their
  counts for `main` and both commits. A is done when they find no lost text, no older text over a newer one, and no
  conflict without another person, apart from the two cases named above.

## For [USER]

1. A, B or C?
2. If A: is it right that a failed save ends when the person leaves the unit and says yes to the question?
3. Faults 1 and 2 on the same branch?
