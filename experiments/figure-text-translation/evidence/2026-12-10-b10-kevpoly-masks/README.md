# 2026-12-10: kevpoly has lost most of its drawing, and why (B10)

Measurements behind item B10 of the chemistry release's decision list (campaign register, the 2026-12-10 ⏭
entry for B1 to B3; figure register ⑲). All read-only, 0 ISK: nothing here wrote under `books/`, and nothing
was bought. The sibling folder `../2026-12-10-b3-b9-measurements/` holds the B3 and B9 evidence.

The scripts are kept **as they were run**, with the absolute paths of the machine they ran on (the repo's
`pylibs/` and a vefur checkout that provides Playwright). Adjust those constants to re-run. Tools: Chromium
through Playwright, Python with numpy and Pillow from the experiment's `pylibs/`.

## What is wrong

Our translated copy `books/efnafraedi-2e/media/CNX_Chem_20_04_kevpoly_IS.svg` (section 20.4) draws only part
of the source's polymer lattice. Most gray chains are gone: the rings lose their flat sides and the bonds
between them are missing; one gray chain and the black one are whole. `renders/ours-720.png` shows it,
`renders/live-june-720.png` (the June copy the reader site serves, `34402e8a6`) and
`renders/openstax-original-720.png` (OpenStax's JPG) show the whole lattice. The copy committed on
2026-09-21 (`104dd04d4`) renders byte for byte the same as today's, so it has been like this since chapter 20
was prepared.

## Why: cairo's masks keep SVG's default units

The composer converts the artwork with `pdftocairo -svg`, and cairo writes each 60%-opacity object as
`<g mask="url(#mask-N)"><use …/></g>`, with a `<mask>` that carries no `maskUnits`. SVG then applies the
default, `objectBoundingBox`: the mask's region is the masked object's bounding box plus 10% on each side. A
perfectly horizontal or vertical line has a box of zero height or width, so its mask region is empty and the
line is not drawn. Diagonal lines have a box with area, which is why the zig-zag survives and the flat parts
vanish.

**The intervention:** `scripts/census.mjs` gives every `<mask>` `maskUnits="userSpaceOnUse"` over a large
region and changes nothing else (the regex is its `fix` function). On kevpoly that rewrites 319 masks and
brings the whole lattice back: `renders/check-fixed-vs-openstax.png` holds the rewritten copy (top) above
OpenStax's original (bottom), line for line the same drawing. `renders/ours-masks-fixed-720.png` is the top
half on its own. The rewrite rebuilds the test copy used for these renders byte for byte from the committed
file.

## Scope: only kevpoly changes visibly

`census.mjs` drew all 24 translated copies that hold a mask (of 711; 1,891 masks, every one with default
units, `census.log.txt`) as they are and rewritten, at 900 px. `scripts/mask_diff.py` compares each pair
(`mask-diff.json`, largest per-channel difference):

- **kevpoly:** 4,363 pixels change by more than 40 levels, up to 181 (`renders/*.asis.png` and
  `*.fixed.png` are its pair).
- **The other 23:** no pixel changes by more than 18 levels. 19 are identical to the pixel. Both Electrolys
  copies move 11 pixels by 1 level, LabDistill 108 pixels by up to 2, and HotCold 9,173 pixels, all but 31 of
  them by 5 levels or less and the largest by 18 (mask edges drawn a little differently). None of that can be
  seen.
- `diff-first-run.json` is the first run's comparison, from a script that was not kept. It agrees with
  `mask-diff.json` on 21 of the 24 rows and differs by a pixel or a few levels on kevpoly (4,362 pixels, up
  to 180), HotCold and LabDistill, so it used slightly different rounding. Both say the same thing: kevpoly
  is the only copy that changes visibly.

Blind spots: one browser engine (Chromium) at one width; Firefox and WebKit were not installed. Copies
composed after 2026-12-10 are not covered. A composer fix would also change the bytes of all 24 copies, not
only kevpoly's pixels, and what that means for each copy's translation record was not measured.

## Labels

kevpoly's 65 labels are all N, O and H, which read the same in Icelandic, so the choice of picture is free of
translation concerns.
