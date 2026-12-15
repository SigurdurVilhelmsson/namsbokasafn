# 18.2's Downs cell picture: „Inntak fyrir NaCl“ above its pointer line (2026-12-15)

**The ruling.** [USER], 2026-12-15, on a fault found on decision 28's preview, after the 12 December rulings:
"For 18.2, fix it: add a placement that moves the „Inntak fyrir NaCl“ block above the line in
CNX_Chem_18_02_DownsCell, redraw the picture and show it to me before any PR." The 12 December ruling had
given this picture a line break only (`dedd0dc82`), and its pointer line ran through „Inn“. Live's copy does
not have that fault; its „fyrir“ runs past the picture's right edge instead.

**The commits.**

| Commit | What |
|---|---|
| `ed8a465bf` | `labelPlacements` gains the figure's `Inlet for\|NaCl` block; `COMPOSER_TABLES_PIN` re-pinned under '6' for `labelPlacements` only, with a dated comment and how to undo it |
| `4cd24b788` | `node tools/figure-run.js --book efnafraedi-2e --chapter 18 --figure CNX_Chem_18_02_DownsCell --stale --force`: 0 ISK, MT spawned for 0 figures |
| `f5bed550f` | `node tools/cnxml-render.js --book efnafraedi-2e --chapter 18 --track mt-preview` |
| `2d85a0759` | The figure register's dated note under the five pictures ruled on 2026-12-12 |

No sidecar changes, so there is no `RULING_COMMITS` entry. The PR is still merged with a merge commit, as the
pin's comment and the figure register name these commits by hash.

**Why `--force`.** A `labelPlacements` entry sits outside `renderHash` and `composedHash`, so it never makes a
figure stale; a figure with a sidecar is redrawn by name, as the 12 December five were.

## The placement

From a scratch `figure-prepare.py` of the source `.eps` (`artworkedits.py --inventory`, PDF page space, y up):
the pointer line is a horizontal stroke at y 184.74 pt, with a white stroke at 185.84 above it, from x 185.28
to 288.83. The English „Inlet for“ / „NaCl“ is set left at x 291.72, baselines 182.67 and 171.67, and
„Inlet for“ ends at the page edge (321.74). Nothing is drawn in x 255–321.74, y 186–231.

The entry: `align` right, `at` [[321.5, 199.0], [321.5, 188.0]], `words` [2, 1], at the source's size. So the
label reads „Inntak fyrir“ over „NaCl“, broken as the English is (it read „Inntak“ / „fyrir NaCl“), set right
at the picture's edge as the English is. „NaCl“ sits just right of the line's end, „Inntak fyrir“ above it.

## Predictions and result

The predictions were written before the recompose ran: [`PREDICTIONS.md`](PREDICTIONS.md). All four held.

1. The pin test went red on `labelPlacements` alone (`c94b7fe55f37ab2c` → `af640d246226f0cb`); the other six
   tables kept their digests.
2. 0 ISK, VERDICT ok, with a NOTE naming the figure as drawn from `labelPlacements`. The sidecar is
   byte-identical. Two text elements change, in the SVG frame: „Inntak fyrir“ at (279.488, 54.590) and
   „NaCl“ at (301.496, 65.590), where „Inntak“ and „fyrir NaCl“ stood at x 282.241. The other 13 text
   elements, every path, the viewBox and the style block (the font subset) are byte-identical.
3. A second `--stale` run reads the figure `skipped-current` and publishes nothing.
4. The render changes one file, the published copy of the SVG, which then equals `media/`'s byte for byte;
   `translation-errors.json` does not move.

**The control, before the entry was in place:** `--stale --force` on the untouched tree published the figure
and changed no byte, so every later diff is the placement's.

**The edge.** Drawn in Chromium at 3×, the label's ink ends 3 px (0.5 pt) inside the picture's right edge.

**Pictures.** [`compare.png`](compare.png): live, the release (`main`) and this branch, each loaded as an
`<img>` as the reader loads it. Live's copy was fetched on 2026-12-15 from the reader site's content path
(200, 119,741 bytes, sha256 prefix `c84fdb9f8e4178ca`; control, a nonsense name in the same folder: 404).
The release's copy has prefix `be41d77ca7560318`, this branch's `5dc7b4e53c7a237a`.

**Against `d2b20edd3`** (the commit group 5's checks and decision 28's preview were measured on): this branch
changes this one picture under `books/`, in its two copies, and nothing else.

## Production check

[`prod-check/ch18-figure-count.sh`](prod-check/ch18-figure-count.sh), read-only and counts only. It is safe to
merge when `this_figure` is 0 in `figure_review` and `figure_block_edit`, `db_file` names production's
`sessions.db`, `figure_review.all` is above 0, and each of the four lines reads `tracked 1, uncommitted 0,
unpushed 0`.
