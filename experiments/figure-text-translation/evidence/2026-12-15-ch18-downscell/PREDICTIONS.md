# 18.2's Downs cell picture: predictions, written before the recompose

Figure `CNX_Chem_18_02_DownsCell`. Base `origin/main` `7cd5eeec1`, worktree namsbokasafn-efni-ch18fig,
branch feat/ch18-downscell-inntak-placement. [USER] 2026-12-15: "For 18.2, fix it: add a placement that
moves the „Inntak fyrir NaCl“ block above the line in CNX_Chem_18_02_DownsCell, redraw the picture and show
it to me before any PR."

Geometry from a scratch prepare of the source .eps: the pointer line is a horizontal stroke at y 184.74 pt
(a white stroke under it at 185.84) from x 185.28 to 288.83. English "Inlet for" / "NaCl" is set left at
x 291.72, baselines 182.67 and 171.67 (11 pt leading), and ends at the page edge (321.74). The area
x 255-321.74, y 186-231 holds no path and no text. The entry: align right at x 321.5, baselines 199.0
("Inntak fyrir") and 188.0 ("NaCl"), words [2, 1], size left at the source's.

Control, before any edit was in place: `--stale --force` on the untouched tree changed no byte (1.5 s).

1. **The pin test** goes red on `labelPlacements` alone; the other six tables keep their digests.
   `figure-config-validate` passes.
2. **The recompose** (`--stale --force --figure`): 0 ISK, MT spawned for 0 figures, VERDICT ok.
   - The sidecar does not change: the entry sits outside renderHash and composedHash.
   - `media/CNX_Chem_18_02_DownsCell_IS.svg`: only the text of this one label changes: its two lines now
     read "Inntak fyrir" and "NaCl" (they read "Inntak" and "fyrir NaCl"), with new x and y. Every other
     text element, every path and the viewBox are byte-identical. The embedded font subset does not change,
     since the characters are the same.
   - **A stop:** any other label moving, a changed viewBox, or a refusal from labelplacements.
3. **Convergence:** a second `--stale` run (no --force) reads the figure current; the tree stays as committed.
4. **Chapter 18's mt-preview re-render:** exactly one file changes under `05-publication/`, the published
   copy of this SVG, which then equals the `media/` copy byte for byte. No page's HTML changes.
   (`translation-errors.json` may move its timestamps only; if so it is restored.)
