# 2026-12-10: where B3's coarse rasters come from, how much of each figure they are, and the text B9's figures draw that the source hides

Measurements behind items of the chemistry release's decision list (campaign register, the 2026-12-10 ⏭
entry for B1 to B3): B3 and B3b in §1 and §2 (figure register ⑱), and B9 in §3 to §7 (figure register ⑯).
B10's evidence (kevpoly's lost lines, figure register ⑲) is in the sibling folder
`../2026-12-10-b10-kevpoly-masks/`. All read-only, 0 ISK: nothing here wrote under `books/`, and nothing was
bought.

The scripts are kept **as they were run**. They carry absolute paths of the machine they ran on (the repo
checkout, its `pylibs/`, a cache directory, a local copy of OpenStax's figure source files, a vefur checkout
for Playwright, and for `origin.py` and `rastat.py` a scratch directory that held `svg_raster.py`, which now
sits beside them). Adjust those constants to re-run; nothing else needs changing. Two scripts in §6 were
written afterwards to reproduce a step whose script was not kept; §6 says how each was checked.

Tools: `pdftocairo` 26.01.0 (poppler 26.01.0), cairo 1.18.4, Ghostscript 10.06.0, Chromium through
Playwright for the renders.

## 1. `raster-origin/`: the ten figures' coarse rasters are mostly OpenStax's own

B3 listed ten figures with content rasters below 2 px/pt and proposed re-rasterising them at a higher
resolution. Before building that, the study asked where each raster comes from.

- **Control first** (`scripts/control.sh`): each figure was re-prepared and re-composed from today's source
  with today's tools. All ten outputs are byte-identical to the committed `media/*_IS.svg`
  (`measurements.json` → `control`), so the arms below vary one thing at a time against the real files.
- **Conversion arms** (`scripts/arms.py`): `pdftocairo -svg` with `-r 72`, `150`, `300`, `600` and other
  settings. With and without `-r 600` the SVG is byte-identical for all ten, and at 72 to 600 on Electrolys:
  the resolution flag does not reach these rasters. `figure-text.config.json`'s `renderDpi` is read by no
  code, so it cannot either.
- **Origin census** (`scripts/origin.py` with `svg_raster.py`; summary in `origin-summary.json`): every
  `<image>` in the composed SVG is matched against the images embedded in the staged source PDF
  (`pdfimages`), by pixel size **and** decoded content. **Eight figures hold only source images**:
  CylGold, CylRebar, Measure, Dalton3, combustion, Barometer, BoylesLaw1 and OzoneHole. The converter
  copies them unchanged, so re-rasterising from the source cannot add detail. **The two Electrolys copies**
  (`CNX_Chem_01_01_Electrolys`, `CNX_Chem_18_05_Electrolys`) hold 511 **generated** images each, all of
  them soft masks drawn at 1 pixel per point, nearly all of them its bubbles, plus 13 source images.
- **Three Electrolys counts, one population:** 511 generated masks; 514 draws in masks below 100 ppi (the
  511 plus 3 of the source images, which are also 72 ppi); 516 masks holding an image (the 511 plus all 5
  source images drawn in masks).
- `measurements.json` also holds `speck_count_chromium_784css_dsf2` (Electrolys, at 784 CSS px and device
  scale 2) and poppler's filter choice when it upsamples a 72-ppi image (bilinear up to 280 dpi, nearest
  from 288).

Blind spots: the origin match needs equal pixel size, so a source image the converter had resampled would
read as generated (none did: every non-Electrolys image matched). The arms test `pdftocairo` flags only,
not other converters.

## 2. `72ppi-share/`: how much of each of the eight figures the 72-ppi images are

For B3b, the share of each figure's pixels that its 72-ppi images carry.

- **Method** (`scripts/ppi_walk.py`): every image draw's resolution from the SVG's composed transforms
  (1 user unit = 1 pt, so ppi = 72 / scale). pdftocairo draws each image through a `<use>`, often inside a
  `<mask>`, and a mask's contents take the transform of each element that references the mask; the walk
  follows both. It writes a copy of the SVG with `visibility="hidden"` on only the `<use>` drawn below
  100 ppi (`draws/*.draws.json` lists every draw). `scripts/render.mjs` renders the original and the copy at
  the reader's CSS width at device scale 2, and a pixel counts as changed when its largest channel moves
  by more than 8 of 255.
- **Results** (`shares.json`): CylGold 0% and CylRebar 0% (14 slivers each, which change no pixel by more
  than 4 levels), Measure 7%, Dalton3 16%, combustion 8%, Barometer 0.7%, BoylesLaw1 0.2%, OzoneHole 1.5%.
  No draw lies between 100 and 163 ppi; the other images are 163 ppi (OzoneHole's map) to 401 ppi.
- **Controls:** hiding every draw reproduces the earlier all-images renders exactly (0 pixels differ in all
  eight), and the low-draw counts match the EPS sources' own (CylGold 14, Barometer 42, BoylesLaw1 20).
- **Why this exists:** a first version hid every embedded image, whatever its resolution, and reported
  Dalton3 24% and OzoneHole 60%. An independent check of the review page found it. These are the corrected
  numbers.
- `windows72*.json`: the crops where the 72-ppi images carry the most detail (gradient-weighted), with each
  figure's registration offset against the reader screenshots, used to judge softness by eye at 2x.

Blind spots: the 8-level threshold and the 100-ppi cut are chosen, not derived (no draw lies between 100
and 163 ppi, so the cut is not sensitive). Judging softness is by eye.

## 3. `clip-census/`: text the source does not show (B9)

The composer draws every text run of a figure over its artwork. A run the source clips away or covers
would then appear in ours only.

- **Method** (`scripts/visibility.py`): for every figure in the cached prepare corpus, the source PDF and the
  text-stripped `artwork.pdf` are rendered at 3 px/pt, and inside each run's glyph box (from its origin,
  direction, advance and size) the census counts the pixels the text removal changed (`vis` = changed
  share of the box). The last line of `visibility.jsonl` is its terminal marker: 453 figures (the 451 with
  a translation record and 2 without one), 16,015 runs.
- **Result:** Measure (`CNX_Chem_01_05_Measure`) is the only figure with runs the source does not show:
  seven runs at `vis` 0, the numbers of the magnified scale outside each zoom box, which the source draws
  inside a clip the size of the box. Six of them fall inside the picture. No other run is below 0.02.
- `control-visibility.jsonl`: a first run of the same script on three figures (PeriodicPU, Measure,
  Barometer). Its rows are identical to the full run's for those three, Measure's seven zero runs included.
- **This census found one of B9's three figures.** An independent check (§4) found the other two, which
  this method cannot see: VapPress1's hidden runs are pieces of words the source shows in part (they read
  0.25 to 0.29 here), and HPerDcmp's are repeats drawn over their own visible copies.

Blind spots: `vis` is the share of a run's box whose pixels change by more than 40 levels, so text that is
partly hidden, or drawn in a colour within 40 levels of what lies under it, reads as partly visible, and
only runs near 0 were looked at (no run outside Measure is below 0.02). The census tells a run the source
hides from one it draws; it does not say why a run is hidden (clip, cover or colour).

## 4. `clip-check/`: glyphs outside the source's clips (B9, the independent check)

- **Method** (`scripts/clipcheck.py`): reads each source PDF's content stream with pdfminer and, for every
  glyph drawn, measures how much of its box lies inside the active clip: the bounding box of each clip path
  under the current transform, with the page CropBox and any Form BBox included. A run is flagged when any
  glyph is not wholly inside; `minfrac` is the smallest share inside.
- **Coverage:** `clipcheck.json` covers the 453 figures of §3's corpus (their staged prepare PDFs).
  `scripts/rest_clip_driver.py` ran the same check on the source PDFs of 224 more translated copies
  (`rest_pdfs.json` names each file; output `rest_clip.json`), and `scripts/clipcheck_names.py` on 9 named
  figures (`named9.json`; output `clipcheck-named9.json`). That is 686 distinct figures of the 699 copies the
  composer draws (711 translated copies less the 12 kept). The other 13 have EPS sources, which the check
  cannot read, and one of them has no source file at all: OrbDiaSh2d, OrbDiaSh2e, Impbioansc, Question7c,
  Ques2anse, CHCl3, ala, gly3D, Aminacidch (the one with none), Ex100602, SimpleCub2, hydronium, OxiRedu2.
- **Result:** runs with a glyph less than half inside a clip, by figure: HPerDcmp 105, Econtable 85,
  Ptableconf 81, Measure 7 and VapPress1 7 (all in `clipcheck.json`), and kevpoly 8 (`rest_clip.json`).
  kevpoly's 8 letters all lie outside the 432 × 298 pt page, where our copy's edge cuts them too, so they
  are not part of B9.

Blind spots: a clip is approximated by its path's bounding box, so a non-rectangular clip can hide a glyph
this reads as inside; soft masks, opacity and objects drawn over text are not seen at all. It says what the
source hides, not whether our copy draws it; §5 and §6 look at our copies.

## 5. `overlaps/`: labels drawn over labels in our copies and in live's

- **Method** (`scripts/overlaps.mjs`, headless Chromium): each `<text>` element's box in root user space;
  two labels overlap when the middle 60% of their boxes' heights intersect by at least 25% of the narrower
  width and 30% of the shorter band. An exact duplicate (same string, boxes at least 90% the same) is set
  aside as a `dup`, because a halo drawn under a fill is one. `gallery.json` lists the files: the release
  copies under `books/efnafraedi-2e/media/` and live's copies, read from a vefur checkout of live.
- **Result** (`overlaps.out.json`, `run.log.txt`): VapPress1 9 overlapping pairs in ours, 0 in live's. HPerDcmp
  100 pairs and 118 dups in ours, with no copy on live. Econtable 0 pairs and 191 dups in ours (41 and 69 in
  live's), Ptableconf 24 and 89 (19 and 69), of different kinds on the two sides. Measure 0 in ours, 2 in
  live's.

Blind spots: only text over text (a label crossing a line or arrow is not seen), overlaps under a quarter of
a width, and text drawn as paths. A hidden twin drawn exactly over its visible label counts as a `dup`, not
a pair, which is what §6 measures.

## 6. `dup-text/`: what removing the exact repeats changes

- **Copies** (`scripts/dedup_text.py`): each composed copy with every exact repeat of a `<text>` element
  removed, the first kept. This script was written after the run to reproduce the dedup copies the run made
  with an unsaved one-off: from the committed media it rebuilds all four byte for byte. Its counts
  (`dedup-counts.jsonl`): Econtable 388 elements, 36 removed; Ptableconf 1,135, 40 removed; HPerDcmp 131,
  40 removed; VapPress1 22, none removed (its overlaps are different strings).
- **Renders** (`scripts/pair.mjs`): each copy and its dedup copy drawn at 1,600 px in headless Chromium.
  Only three crops are kept here (`*.crop.png`), not the full renders.
- **Pixel differences** (`scripts/pixel_pairs.py`, output `pixel-pairs.json`; HPerDcmp is the positive
  control, VapPress1 the negative): in PIL grayscale, pixels over 40 levels, over 20, and the largest change,
  Econtable 291, 1,295, 52; Ptableconf 819, 1,907, 83; HPerDcmp 325, 2,149, 65; VapPress1 0, 0, 0. The
  stricter largest-channel metric gives 984, 2,496, 55; 1,556, 2,866, 85; 2,084, 3,794, 71; and 0. The
  decision list first quoted 292, 1,289, 52; 821, 1,906, 83; and 314, 2,145, 65, from an unsaved computation
  on these same renders. The grayscale metric matches its maxima exactly and its counts within 4%, so it was
  a grayscale difference with other rounding. Either way the tables change by the same order as the control.
- **HPerDcmp's count:** 131 `<text>` elements, 3 of them empty; the other 128 carry 31 different strings
  when surrounding spaces are trimmed (32 untrimmed: `" s"` and `"s"`).

Blind spots: only byte-identical repeats are removed, so a twin offset by a fraction of a unit, or with
other attributes, stays; and pixel counts at one width do not say how heavy a line looks to a reader.

## 7. `live/`: what the reader site serves today

`fetch.json`: hashes of the three figures as the reader site served them on 2026-12-10, with the control.
Measure and VapPress1 are byte for byte the copies committed on 2026-06-26 (`9269fcda8` and `34402e8a6`).
HPerDcmp has no translated copy there: its request returns the same nginx 404 page as a name that does not
exist, and the page uses OpenStax's JPG, byte for byte the source's.
