# 2026-12-10: the evidence behind acting on the B1b, B3c, B9 and B10 rulings

[USER] ruled five items of the chemistry release's decision list on 2026-12-10: B1b (openstax-width),
B3b (accept), B3c (two files by written exception), B9 (best-existing) and B10 (keep-live). The campaign
register's 2026-12-10 entries record the rulings. The measurements that informed them are in the sibling
folders `../2026-12-10-b3-b9-measurements/` and `../2026-12-10-b10-kevpoly-masks/`. This folder holds what
was measured while **acting** on them, on the branch `feat/chem-release-rulings-2026-12-10`:

| Section | What it checks | Commits it supports |
|---|---|---|
| §1 `b1b-openstax-width/` | how wide openstax.org draws an inline drawing, and what B1b predicts | the B1b render change |
| §2 `render-check/` | the whole-book render changed exactly what was predicted | the mt-preview re-render |
| §3 `b3c-proof/` | maskSupersample is inert with an empty table and does what B3c needs at factor 4 | the mechanism and the B3c entries |
| §4 `b3c-recompose/` | the two Electrolys copies, recomposed by name | the two Electrolys media files |
| §5 `b9-b10-refont/` | the two June copies B9 and B10 keep, re-fonted without moving a character | the VapPress1 and kevpoly kept copies |

Nothing here was bought and nothing called a model: 0 ISK. The instruments are read-only. The steps they
check wrote under `books/` on that branch, through the documented tools only: `figure-run.js` (§4),
`retire-translated-figure.js`, `cnxml-inject.js` and `cnxml-render.js` (§2).

The scripts are kept **as they were run**. They carry absolute paths of the machine they ran on: the repo
checkout, a release worktree under a cache directory, two vefur checkouts used for Playwright, and cache
directories. Adjust those constants to re-run. Tools: Chromium through Playwright, Node 22, and Python 3
with the figure track's `pylibs/` (numpy, Pillow) where a script imports them.

## 1. `b1b-openstax-width/`: how wide openstax.org draws an inline drawing, and what B1b predicts

B1b sizes a translated copy outside a figure the way openstax.org draws the original image.

**The rule, measured.** OpenStax draws such an image at *f* × min(*natural*, *box*). *natural* is the
original raster's pixel width, *box* is the content width of the element the image sits in, and *f* is 0.6
for `scaled-down`, 0.3 for `scaled-down-30` and 1 for an image with no class. Two measurements establish it:

- **`inline-census/`** holds the 2026-12-09 measurements of openstax.org: `os-inline-img.json` and
  `os-inline-img-eager.json` at desktop width, and `os-scaled30.json` with its member list at desktop and
  phone width. It also holds the census that tested the rule against them (`scripts/census.py` →
  `model-validation.json`, `final-draft.json`, `summary.json`). The results:
  - An unclassed image narrower than the box draws at its natural width, within 2 px, in 26 of 26
    translated rows, 19 of 19 untranslated rows and 7 of 7 lazy-loaded rows.
  - The other 15 rows (10 capped at the box, 5 `scaled-down`) are reproduced within 2 px by
    min(*natural*, *box*) × 0.6-if-scaled-down.
  - The natural width matches in 44 of 44 `scaled-down-30` rows.

  The scripts that took the 2026-12-09 measurements were not kept as files. Each row records its page,
  element, viewport and the width read, and §1's next instrument reproduces one of them.
- **`os-media.json`** (`scripts/os-media.mjs`) holds the 47 drawings that sit inside an example or exercise
  paragraph, which our renderer writes as `span.scaled-down`: 26 `scaled-down` and 21 `scaled-down-30`.
  Each is keyed by the CNXML media id that OpenStax keeps on `span[data-type=media]`. They were measured at
  desktop (1280×900, device scale 1) and phone (390×844, device scale 2).
  - Controls: the element exists; it holds exactly one `<img>`; that image's `naturalWidth` equals the
    original raster's width; and one 2026-12-09 drawing (SigDigits5, 390 px) reproduces.
  - All 96 rows obey *f* × min(*natural*, *box*) to within 0.6 px.
  - The boxes are 761 px (a section), 697 px (`div.body`), and 699 or 708 px (problem containers) on
    desktop; on phone they are 358, 294, and 296 or 305 px.
  - `targets.json` → `targets-classed.json` → `targets-by-media.json` list the 47 drawings and how each was
    keyed. `scripts/os-span.mjs` → `os-span.json` is the first version, which keyed each drawing by its
    paragraph and position. `scripts/os-probe-one.mjs` probes one page.

**The prediction.** `cnxml-inline-media.json` lists the 522 media outside figures in the CNXML; 390 of
them are translated. `scripts/predict.py` is an independent Python reading of the rule: it parses each
JPEG's and SVG's size itself and rounds as `Math.round` does. It wrote `b1b-predicted.json`:
- 202 rows at ×1;
- 154 rows at ×0.6;
- 34 rows kept at print size. These are the `scaled-down-30` images, decision B7's population, which B1b
  leaves alone.

355 of the 356 rows the rule sizes change size. §2 checks the renderer against this file.

**What our reader then draws** (`scripts/span_gap.py` → `span-gap.json`). This is computed, not measured.
- On desktop, 3 of the 26 `scaled-down` in-paragraph drawings draw more than 10% wider than OpenStax does:
  ICETable5, notiso1 and notiso2, at about 600 px against about 420 (1.44×).
- On phone, all 26 do: by 1.44× at the narrower container bound, and by up to 1.8× at our column width.

The cause is in vefur. Its only cap on these images is Tailwind preflight's `img { max-width: 100% }`. Its
60% rule covers `.media-inline.scaled-down img`, the drawings hoisted out of body paragraphs, and not the
`span.scaled-down` ones. The same 60% cap on `span.scaled-down img` would close the gap. That change is
vefur's to make, and the decision list carries it.

Blind spots:
- These are two days' measurements, and OpenStax can change its CSS. The unclassed factor rests on the
  2026-12-09 rows; the `scaled-down` factor on both days; the `scaled-down-30` factor on 2026-12-10's 21
  rows.
- `predict.py` agreeing with the renderer (§2) shows that two implementations read the rule the same way. It
  does not show that the reading is right; the OpenStax rows are what anchor the reading.
- `span-gap.json` is computed from the width attribute and a container width that is bracketed, not
  measured (our column, and the column less 64 px). It is not a measurement of our reader.
- The render goldens cannot see sizes, because their fixtures have no media directory. The B1b unit tests
  use fixtures; §2 is the only check of the sizes on the real book.

## 2. `render-check/`: the whole-book render changed exactly what was predicted

`PREDICTION.md` was written before the run, with the tree at 919023548. `compare_render.py` takes every
changed page under `05-publication/mt-preview/` and splits both the `HEAD` copy and the new one into
`<img>` and `<figure>` open tags and the text between them. The tag scan respects quoted values, so a raw
`>` inside an attribute cannot cut a tag short. The text between tags must be identical, and every tag that
differs must be one the prediction names. Anything else is a failure. All 23 chapter keys were rendered.

`compare.json` records:
- 63 pages changed;
- the 355 B1b images, each at exactly its predicted width and height, with 0 mismatches;
- the 7 other predicted changes:
  - VapPress1 564×217 → 1300×500;
  - kevpoly 576×397 → 1300×897;
  - Measure → `CNX_Chem_01_05_Measure.jpg` at 1300×743;
  - HPerDcmp → `CNX_Chem_12_04_HPerDcmp.jpg` at 1000×315;
  - three figures losing their `data-figure-review` badge;
- 0 failures.

The render commit's message records the shell checks that go with it:
- the published copies of both Electrolys figures, VapPress1 and kevpoly are byte-equal to their `media/`
  copies;
- 0 references to the two retired `_IS` names remain in `03-translated/` or in any page;
- there are 0 raw `[[` before and after;
- no page was added or removed, and the slug maps are unchanged.

Blind spot: this answers *did exactly the predicted things change*, never *is this right*. Rightness rests
on §1 for the sizes, on §3 and §5 for the image bytes, and on the rulings for the choice of picture. It
reads HTML pages only.

## 3. `b3c-proof/`: maskSupersample is inert with an empty table and does what B3c needs at factor 4

`SUMMARY.json` holds every proof number; `bin/summary.py` wrote it from the proof outputs. The scripts in
`bin/`:
- `proof_run.sh` runs `figure-prepare.py`, the ring census and `figure-compose.py` from the committed
  sidecar, with the argv, cwd and environment `tools/figure-run.js` uses.
- `make_k4_config.py` writes the shipped config with both Electrolys copies at factor 4.

**Inert.** With the shipped empty table, four figures were re-prepared and re-composed: both Electrolys
copies, CylGold and combustion. Each came out byte-identical to its committed copy (sha256 prefixes in
`SUMMARY.json`), and no `prepare.json` carries a `maskSupersample` key.

**Effect at factor 4.** Both Electrolys copies give the same numbers:
- `prepare.json` reports 511 masks grown and 13 unchanged, with 539 masks before and after.
- `ppi_summary.py`: the 511 move from 1.0 to at least 4.0 px/pt. Three embedded source rasters stay at 1.0.
- `identity.py`, with its own tag scan and normaliser, independent of `masksupersample.py`: every byte
  except the grown images and their `<use>` transforms is identical.
- figweight: 991,643 B against 944,388 (+5.0%), and the copy stays vector.
- `render.mjs` + `composite.py`, at the reader's width (784 CSS px at device scale 2, so 1568×1018 device
  px): 6,754 pixels differ, 2,001 of them by more than 8 levels, none by more than 40; the maximum is 37.
- `rings.py`: a direct scan of every mask holding an image at least 5 px on each side finds 0 rings before
  and 0 after. A ring planted in the page-sized mask is caught by that scan on both sides.
  - At exactly 4 px, the ring statistic reads the outer row against itself, so every 4-px hit is an artefact
    (7 before, 335 after; `rings.py`'s docstring).
  - The stock census examines 1 mask before and 0 after, and misses the planted ring after. That is the
    first blind spot below.

**Why factor 4.** The prototype `proto_donor.py` tried factors 2, 3 and 4 (`results/proto-*.log.txt`). At 2,
486 masks grow, but 25 keep their size and still differ, so a byte-for-byte splice of the unchanged ones is
impossible. At 3 and at 4, all 511 grow and none of the rest differ.

The two committed Electrolys copies are byte-identical to this proof's factor-4 output (§4, prediction P2).

Blind spots:
- **The ring census cannot see a figure with an entry.** `figrings.find_candidates` skips any mask whose
  `<use>` carries a transform, and the splice gives one to every grown mask's `<use>`. For such a figure the
  census examines nothing, and its gate prints that there is nothing to gate. That is not a pass: the direct
  scan in `rings.py` is the check to run instead. The config's `_maskSupersample` note says the same.
- The render was compared in Chromium only, at one width and one scale.
- The proof ran on the builder's snapshot. That snapshot equals the committed mechanism except for that one
  sentence in the note.
- `ppi_summary.py` reads draws files written by `ppi_walk.py`, which is committed at
  `../2026-12-10-b3-b9-measurements/72ppi-share/scripts/ppi_walk.py`. The `proto_*.py` and `smoke.py`
  scripts are the build's prototypes and smoke test, kept for the record.

## 4. `b3c-recompose/`: the two Electrolys copies, recomposed by name

`PREDICTIONS.md` lists four predictions, written before the run; all four held:
- P1: exactly the two media files change;
- P2: each is byte-identical to §3's factor-4 output;
- P3: the stale census reads 451 current and 0 stale;
- P4: the run spawns MT for 0 figures.

The three Python suites `figure-run.js` needs were run first, and each printed ALL PASS (`test_*.log.txt`).
Each chapter was then dry-run and run (`ch01-*.log.txt`, `ch18-*.log.txt`):

    node tools/figure-run.js --book efnafraedi-2e --chapter 1 --figure CNX_Chem_01_01_Electrolys --stale --force
    node tools/figure-run.js --book efnafraedi-2e --chapter 18 --figure CNX_Chem_18_05_Electrolys --stale --force

`--stale` refuses to buy, and `--force` names `--figure` so that it recomposes only that figure.
`COMPOSER_VERSION` stays '6' under the written exception. Bumping it to '7' is [USER]'s to schedule after
the sync.

## 5. `b9-b10-refont/`: the two June copies, re-fonted without moving a character

B9 keeps VapPress1's June copy and B10 keeps kevpoly's. Both were re-fonted with `refont.py` (b93703970),
as the twelve earlier kept copies were: the Liberation Sans 1.07.4 faces are replaced by FigIS subsets of
Liberation Sans 2.1.5, with the licence in `<metadata>`.
- The inputs are the June blobs, `git show 34402e8a6:books/efnafraedi-2e/media/<basename>_IS.svg`
  (VapPress1 sha256 `caace50c…`, 199,999 B; kevpoly `bb7071a0…`, 245,741 B).
- The outputs are the committed media files.
- `*.refont.json` and `*.refont.err.txt` are `refont.py`'s report and stderr. The "FFTM NOT subset…
  dropped" line is benign.

`probe.mjs` (Chromium, through efni's `server/` Playwright) reads every character's start position and
advance, with `getStartPositionOfChar` and `getExtentOfChar`, in the June copy and in the re-fonted one. It
also takes device-scale-2 screenshots of the June copy, the re-fonted copy, and the June copy with every
`<text>` removed. `compare.py` diffs the pixels. Text ink is measured, not assumed: it is wherever the June
copy differs from the June copy without text, dilated by 2 px.

Results (`probe.json`, `compare.json`):

| | characters at the same position and advance | text-ink pixels | pixels changed outside the ink | pixels changed inside the ink |
|---|---|---|---|---|
| VapPress1 | 125 of 125 | 47,904 | 0 | 11,258 |
| kevpoly | 65 of 65 | 88,499 | 0 | 4,958 |

The changes inside the ink are the glyph outlines of Liberation Sans 2.1.5 against 1.07.4, which is what a
re-font is. Every embedded face reported `loaded` in `document.fonts` (June: 3 for VapPress1 and 2 for
kevpoly; re-fonted: 1 each).

**Positive controls**, so that neither null is a blind instrument (`make_controls.py` → `controls/`):
- `ctl-font` corrupts the re-fonted copy's embedded font data, so its face fails and the browser falls back.
  `probe.mjs` reports 125 of 125 and 65 of 65 characters moved.
- `ctl-pixel` adds one 6×6 rect one level off white (`#fefefe`), drawn last near the top-left corner.
  `compare.py` reports 1,369 and 1,081 pixels changed outside the ink. Drawing it last matters: VapPress1's
  artwork is one full-size JPEG `<image>`, and a rect drawn first sits under it, where the control reads 0. Beside this, a structural check found each output identical to its June blob outside `<style>`,
the `font-family` attributes and `<metadata>`: the same counts of `<text>`, `<path>` and no-break spaces,
FigIS as the only family, and no Liberation name outside the licence metadata.

Blind spots:
- Chromium only. The twelve earlier re-fonts (PR #538, register §C140 ㊾) were checked in Chromium, Firefox
  and WebKit. Neither Firefox nor WebKit is installed on this machine. WebKit draws a no-break space with the
  space glyph: VapPress1's five no-break spaces are covered, because its subset carries U+0020, and kevpoly
  has none.
- The 2-px dilation counts any change within 2 px of a glyph as text.
- The first run used a 1280-px viewport, which clipped these 1300-px-wide figures by 20 px. The run kept here
  used 1400 px. Both runs read 0 pixels changed outside the ink.
