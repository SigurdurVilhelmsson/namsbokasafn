# Chapter 10's table picture: „etýlenglýkól“ in one word (2026-12-14)

**The ruling.** [USER]'s sync decisions of 2026-12-13, decision 2, "Mend both before the sync" (the
recommendation; `test-results/chemistry-sync-decisions-2026-12-13/` on PR #1001's branch). One of the
two faults: the picture `CNX_Chem_10_02_Question4_img` (chapter 10's exercises) wrote „etýlen glýkól“ in
two words, where the chapter's text and live's picture write „etýlenglýkól“.

**The commits.**

| Commit | What |
|---|---|
| `ae5db627b` | The sidecar alone: the block's value, `composerVersion` '6', `renderHash` recomputed over the new blocks (`computeRenderHash`/`writeSidecar` from `tools/lib/figure-text-sidecar.cjs`). `composedHash` is left for the recompose. The same shape as §C140 ㉕'s `4e52722f0`. |
| `ff1c330dd` | `RULING_COMMITS` names `ae5db627b` `recommendation-accepted`; `figure-label-status.json` is written with `node tools/figure-sidecar-rulings.js --book efnafraedi-2e --write`: one new entry, provisional |
| `088a79fd6` | `node tools/figure-run.js --book efnafraedi-2e --chapter 10 --figure CNX_Chem_10_02_Question4_img --stale`: 0 ISK, MT spawned for 0 figures |
| `b8ed289d1` | `node tools/cnxml-render.js --book efnafraedi-2e --chapter 10 --track mt-preview` |

Because `RULING_COMMITS` names `ae5db627b`, the PR is merged with a merge commit, never squashed or rebased.

**Why the sidecar commit stamps `renderHash`.** `figure-run.js` never recomputes it (its refusal text says the
review page's approval is the only writer that does), and `isStale` compares it with the blocks. A word
changed without it would be redrawn by every later `--stale` run. With it, the second run is a no-op (below).

## Predictions and result

The predictions were written before each step ran: [`PREDICTIONS.md`](PREDICTIONS.md).

1. Held: the sidecar diff is three lines; `composedHash` kept.
2. Held: after `ae5db627b` and before the classification, `--check` exits 1 and refuses exactly this block.
3. Held: one entry (`reviewStatus` provisional), whose `bought` is the label as bought on 2026-09-20;
   `--check`: 549 entries in 208 figures (`recommendation-accepted` 349).
4. Held: the dry run classes the figure `translated`, where before the edit it read `skipped-current`.
5. **Partly missed, and explained.** The SVG changes in two lines, not one:
   - the label's text, and its `x` by +1.25 pt (34.110 → 35.360). That is half a space at 9 pt (0.2778 em):
     the label is centred over its formula and keeps its centre. The prediction had it left-set.
   - the regular weight's embedded font subset, which drops the space glyph: „etýlen glýkól“ held the only
     space set in weight 400. The prediction assumed the space was used elsewhere in that weight.

   Held: the formula line, the viewBox and the other 39 text elements are byte-identical; the sidecar moves
   `composedHash` only (to `e0b2753c0678644c`, equal to `renderHash`).
6. Held: a second `--stale` run reads the figure `skipped-current`, publishes nothing, and no byte moves.
7. Held: the render changes one file, the published copy of the SVG, which then equals `media/`'s byte
   for byte; no page's HTML moves, and `translation-errors.json` does not move.

**The control, before any edit:** `--stale --force` on the untouched tree recomposed and published the
figure and changed no byte, so this box reproduces the committed picture and every later diff is the word's.

**Reach.** After the branch no sidecar and no rendered page writes „etýlen glýkól“; „etýlenglýkól“
appears in the rendered pages of chapters 10 (9), 11 (8) and 20 (3). Live's copy of the picture
(fetched 2026-12-14 from the reader site's content path: 200, 195,683 bytes; control, a nonsense name in
the same folder: 404) writes „etýlenglýkól“.

**Looked at in Chromium** (the repo's E2E browser), beside OpenStax's English and live's picture:
[`zoom.png`](zoom.png) is the label's cell in live's picture, before, and after.

**Outside this ruling, not changed.** This picture's alt text gives acetone the formula C₂H₅OC₂H₅
(diethyl ether's). OpenStax's English alt has the same slip („acetone C subscript 2 H subscript 5 O …“),
so the translation repeats it.

## Before the merge: [USER]'s count on production

[`prod-check/ch10-figure-count.sh`](prod-check/ch10-figure-count.sh), read-only, counts only:

- `figure_review` and `figure_block_edit` rows for this basename (exact match), with each table's total and
  the database file opened as the control;
- for the four files the branch changes, whether production's checkout holds an uncommitted or unpushed copy;
  `tracked 1` on each line is the control.

Tested on a planted throwaway database: it counted the planted row for this basename, left out a
lookalike basename, and named the planted file. Safe to merge when `this_figure` is 0 in both tables
(with `db_file` naming production's `sessions.db` and `figure_review.all` above 0), and every line reads
`tracked 1, uncommitted 0, unpushed 0`.
