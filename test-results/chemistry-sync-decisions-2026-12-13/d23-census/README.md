# Decisions 2 and 3: what chapter 17's Fable run has to change, counted 2026-12-14

> **FROZEN EVIDENCE.** A count made on 2026-12-14, before any paid call. Status and what follows → the campaign register's ⏭ 2026-12-14 entry for the vefur merges and [USER]'s rulings on chapter 17's run (`docs/plans/2026-07-21-post-item17-followup-campaign.md`).

[USER]'s sync rulings of 2026-12-13 (`../rulings.json`) reopen the release for two faults in chapter 17:
- **Decision 2:** 17.3 and 17.4 write the electrodes „bakskaut“ and „forskaut“ in 14 places, where the equations and the rest of both pages write „katóða“ and „anóða“.
- **Decision 3:** the running text writes the cell potential's index „ker“ in 11 places and „cell“ in 3. All 50 equations write „cell“, by [USER]'s ruling of 4 September, so the text is to write „cell“ too.

This count checks both numbers before the run, and lists the segments the run has to re-request.

## How

- **What was read:** efni `d966748d0` (the release checkout, no local change), chemistry's `mt-preview` pages for chapter 17. These are the pages the sync would publish.
- **Instrument:** `census-rendered.py`. It counts two things on the rendered pages, each keyed on the nearest element id:
  - every `<sub>` outside `<math>` whose text is one of `ker`, `cell`, `bakskaut`, `forskaut`, `skaut`, `katóða`, `anóða`;
  - every word of ordinary text that contains `bakskaut` or `forskaut`.
- **Output:** `census-ch17.json`.

## The counts

| In chapter 17's rendered pages | Count | Ruled |
|---|---|---|
| `bakskaut` / `forskaut` as the index of *E* | 5 + 5 | |
| words containing them (`bakskautinu` ×2, `forskautinu`, `sinkforskautinu`) | 4 | |
| **electrode places in all** | **14** | 14 |
| „ker“ as the index of *E* | 11 | 11 |
| „cell“ as the index of *E*, in text | 3 | 3 |
| **`skaut` as the cathode's index** | **1** | not on the page |

- **The 11 „ker“:** 5 in 17.3 (two of them in term spans), 3 in 17.4, and one each on the key-equations, key-terms and summary pages.
  - The key-terms one is 17.2's glossary entry (`m68822`), which that page collects.
  - The key-equations one is a table cell with no id of its own (segment `m68824:entry:auto-80`).
- **`skaut`:** in 17.3's paragraph `fs-idm225182656`, the text reads *E*°<sub>skaut</sub> > *E*°<sub>anóða</sub>, where the English has *cathode* and *anode*. [USER] ruled on 2026-12-14 that the same run fixes it.

## What the run re-requests

11 segments, in three study-frozen units. All three have a freeze marker in `02-mt-output/ch17/`.

| Unit | Section | Segments |
|---|---|---|
| `m68822` | 17.2 | `glossary-term:fs-idm153779040-term` |
| `m68823` | 17.3 | `para:fs-idm173091280`, `para:fs-idm172543920`, `para:fs-idm225182656`, `para:fs-idm223903632`, `para:fs-idp43740416` |
| `m68824` | 17.4 | `para:fs-idp72968608`, `para:fs-idp34686320`, `para:fs-idp47526144`, `para:fs-idp18466656`, `entry:auto-80` |

⚠️ **`m68824`'s pure MT and Fable layer hold three segment ids twice:** `fs-idp101579952`, `fs-idp18466656` and `fs-idp34686320`. Its English in `02-for-mt` holds each once.
- The copies of `fs-idp18466656` and `fs-idp34686320` are identical, and both of those segments are in the run.
- `fs-idp101579952`'s two copies differ. It is not in the run.
- **A parse keyed on segment id keeps one copy of each.** This count's first instrument did that and fell short of the totals, which is why the count above reads the rendered pages. The run and the layer change have to handle the repeated ids.

## Controls and limits

- **Outside chapter 17:** none of these indexes occurs as a `<sub>` anywhere else in the Fable layer.
- **Words outside the rulings:** forskaut/bakskaut also appear in two figure alt texts, which screen readers read and the page does not show:
  - chapter 1's fuel cell (`m68667:alt:fs-idp123844096-alt`);
  - chapter 18's Downs cell (`m68830`).

  Chapter 18's text otherwise writes katóða and anóða. Neither alt is ruled, and the run does not touch them.
- **Blind spot:** the census does not read attributes, so it cannot see an alt text. That is why chapters 1 and 18 count as empty.
  - Its word detector is shown to work by chapter 17's own 4 words.
  - A word-boundary match would have missed `sinkforskautinu`.
- **Chapter 17's figures:** 16 have a sidecar in `figure-text/`, and none draws bakskaut or forskaut.
  - Their labels write katóða and anóða, or rafskaut for *electrode*.
  - In 8 of them the two words occur only in `mtAlternatives`, the machine translation's recorded alternative, which is not drawn.
  - The picture in decision 2 is chapter 10's (`CNX_Chem_10_02_Question4_img`).

## The count before the re-cut

`recut-count.cjs` is the count [USER] runs on production before the re-cut, in the same scope as the count for m68741 on 2026-12-12.
- **What it counts:** for every `sessions.db` table that has both a `book` and a `module_id` column, research tables excluded, the rows for the three units, with the whole book's total beside them as the control.
- **What it never reads:** text, a user id or a name. It opens the database read-only.
- **Tested:** only on a made-up database, where it counted the one qualifying row and left out a research table, another book and another unit. Never on real data.
- **Run it on production:**

  ```
  cd ~/repos/namsbokasafn-efni/server && /usr/bin/node ~/recut-count.cjs
  ```
