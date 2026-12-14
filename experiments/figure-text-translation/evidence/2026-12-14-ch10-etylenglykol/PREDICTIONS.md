# Chapter 10's ethylene glycol picture: predictions, written before each step ran

Figure `CNX_Chem_10_02_Question4_img`. Base `origin/main` `d966748d0`. Written 2026-12-14, after the
control (a forced recompose of the untouched tree changed no byte) and after the sidecar edit was made
but before it was committed.

1. **Commit A (the sidecar alone).** Three lines change: the block's value, `composerVersion` "4" → "6",
   and `renderHash` 61b37d87d9951e1b → e0b2753c0678644c. `composedHash` stays 61b37d87d9951e1b. Same shape
   as §C140 ㉕'s `4e52722f0`.
2. **The rulings check after commit A, before RULING_COMMITS names it:** exit 1, refusing the block
   `ethylene glycol|CH2(OH)CH2(OH)` of this figure as changed by an unclassified commit.
3. **After commit B (RULING_COMMITS + `--write`):** `figure-label-status.json` gains exactly one entry, for
   this block: origin `recommendation-accepted`, commit = A's full hash, `bought`
   "etýlen glýkól CH2(OH)CH2(OH)", value "etýlenglýkól CH2(OH)CH2(OH)". Nothing else in the file moves.
   `--check` exits 0 with 549 entries in 208 figures (recommendation-accepted 349).
4. **Dry run before the recompose:** the figure reads stale (`--stale` selects it), 0 billable characters.
5. **The recompose (`--stale --force --figure`):** 0 ISK, MT spawned for 0 figures.
   - Sidecar: only `composedHash` moves, to e0b2753c0678644c (= renderHash).
   - `media/CNX_Chem_10_02_Question4_img_IS.svg`: one `<text>` element's content changes, from
     "etýlen glýkól" to "etýlenglýkól". Its x and y stay (34.110, 173.341): the label is left-set in its
     cell. The `CH2(OH)CH2(OH)` line, the viewBox and every other element are byte-identical. The embedded
     font subset does not change, because every character of the new word is in the old one.
   - **A stop:** any change to the formula line, the viewBox, or any other label.
6. **Convergence:** a second `--stale` run reads the figure current (skipped-current), and the tree stays clean.
7. **Chapter 10's mt-preview re-render:** exactly one file changes under `05-publication/`, the published
   copy of this SVG, which then equals the `media/` copy byte for byte. No page's HTML changes (the
   picture's size is the same). Anything else is a stop. (`translation-errors.json` may move its
   timestamps only; if so it is restored, as before.)
