# Experiment — translating text inside OpenStax figures

🔴 **THIS DIRECTORY IS ON THE DRIVER'S PATH AT BOTH ENDS — IT IS NOT UNREFERENCED SPIKE CODE.**
`tools/figure-run.js` spawns `figure-prepare.py`, `translate-blocks.mjs` and `figure-compose.py`
once per figure, and calls `publishFigureSvg` in-process for the last step;
`server/services/figureReviewService.js` requires `tools/lib/figure-enumerate.cjs`. Downstream of
that: `figure-prepare.py`'s summary integers are what `tools/lib/figure-classify.js` classifies on,
and `figure-compose.py`'s key-set comparison is a money gate. The single-figure commands below are
the manual/debug route and still work. **Status → [REGISTER.md](REGISTER.md).**

| what | where |
|---|---|
| **open work, decisions, defects** | **[REGISTER.md](REGISTER.md)** — the ONE owner of this track's status |
| conclusions and measurements | [FINDINGS.md](FINDINGS.md) — frozen evidence |
| how to run it | this file |
| settings the code reads | [figure-text.config.json](figure-text.config.json) |
| machine-specific source paths | `sources.local.json` (gitignored; copy the `.example`) |

Nothing here carries a status verb except REGISTER.md. The campaign register in
`docs/plans/` points here and never restates.

OpenStax supplied figure **PDFs** for artwork whose published form in this repo is a
flattened `.jpg`. This experiment asks whether the text inside those figures can be
extracted, translated and re-injected mechanically, instead of an editor rebuilding
each image by hand.

**Answer: yes.** Proven end to end on `CNX_Chem_01_01_SciMethod.pdf` — 79 positioned
text runs → 14 translatable blocks, including reassembling four labels set on circular
arcs out of 44 individual glyph placements.

## Why the PDF and not the jpg

The published `books/efnafraedi-2e/01-source/media/CNX_Chem_01_01_SciMethod.jpg` is a
**200 dpi render of this exact PDF, pixel-exact at 1300 × 766**. So the PDF is not a
reference *for* the figure — it is the figure's source, and it carries the artwork,
the text, and the text's exact placement.

Measured: re-rendering the artwork from the PDF reproduces the published raster to
**0.008 % of artwork-only pixels** (67 of 813 652). The jpg holds no layout the PDF
lacks, and stripping text *in the PDF* — where it is a separate object that simply is
not drawn — avoids having to erase baked-in pixels from a raster.

The jpg's real job here is different and important: **it is the oracle**. See below.

## Two source trees — get the edition right

The OpenStax delivery is **two trees**: every 1st-edition image, and a second tree
holding **only** the images updated or added for the 2nd edition. A figure present in
the updates tree must be taken from there.

▶ **Sourcing a superseded illustration is invisible in the output** — it is a
correct-looking Icelandic translation of the wrong picture, and no check downstream can
see it. So the precedence is code with a test (`sources.py`, `test_sources.py`), not a
note. Configure the paths once:

```bash
cp sources.local.json.example sources.local.json   # gitignored; edit in your paths
python3 sources.py efnafraedi-2e CNX_Chem_01_01_SciMethod
```

`figure-text.config.json` holds `editionPrecedence`. It does **not** hold the filename
suffix — that is owned by `tools/generate-image-mapping.js` (`DEFAULT_SUFFIX`).

**§C140 ⑦ — a resolved candidate can still be the wrong kind of file: a production page, not a
figure.** The resolver takes the first candidate an edition offers in format order, and that can be a
Letter-size Art Dialogue Sheet or InDesign placement page rather than the real vector artwork — both
classify `translated`, so a paid run would buy sheet chrome and a filename. `sources.py`'s
`resolve_detail()` checks each candidate's page size against known standard paper sizes and skips a
page-sized candidate for the next one in format order; if every candidate the edition offers is a page,
the figure is **refused** with reason `production-page` rather than resolved. It does **not** fall
through to a lower-precedence edition — the edition still decides *which picture*. `resolve()` keeps its
old `(path, edition)` signature for existing callers; `resolve_detail()` is the new entry point that also
reports a refusal, so a caller can tell "no artwork anywhere" apart from "the only artwork here is a
production page". Measured, frozen: [`evidence/2026-09-16-c7-build/`](evidence/2026-09-16-c7-build/README.md).

**§C140 ㊵, ㊾ — five rules decide what the resolver may return, in this order; the fifth is the normal
lookup** (designs: `docs/superpowers/specs/2026-10-01-c140-c40-retire-and-pins-design.md`; for
`keptCopies`, D1 of `docs/superpowers/specs/2026-10-02-c140-step2-recompose-pass-design.md`):

1. **`retiredFigures`** — a [USER] ruling retired the figure's *translated copy*: refused as
   `retired`, and never mapped again. Carry a retirement out with
   `node tools/retire-translated-figure.js --book <slug> --retire <names>` (row and translated copy),
   then, after ②'s whole-book re-render, `--prune` (published copies nothing references). Both are dry
   runs unless `--apply`. A retire that would delete or write anything refuses unless
   `image-mapping.json` is tracked and unmodified in git (commit it first, so a failed retire is restored
   exactly), and it never deletes a file that a row it keeps, a legacy `figureId` row included, still
   names. Neither mode deletes a copy git does not track as a plain, unmodified file: `--prune`
   keeps an assume-unchanged or skip-worktree copy, and `--retire` refuses to run.
2. **`keptCopies`** — a [USER] ruling KEEPS the figure's *translated copy* as it is, the inverse of 1:
   refused as `kept`, so no run recomposes it, buys it again or publishes over it, on plain, `--stale`
   and `--force` runs alike. Its image-mapping row and its `_IS` file stay, and the validator requires
   both. The refusal is the re-buy lock, so a kept figure needs no sidecar.
3. **`supersededArtwork`** — the only vector in the delivery is known to be superseded by the published
   figure: refused as `superseded`. A figure may also be in 1 or 2, and then that rule wins (so the run
   prints `REFUSED — retired` or `REFUSED — kept`). Like the other tables, a key acts by its presence:
   an entry whose reason is empty or null still refuses.
4. **`artworkPins`** — the ONE file a figure's artwork comes from, as a tree key plus a path inside it.
   An `alias` fills a hole in the delivery and is refused as `pin-conflict` once any file matches the
   basename; an `override` deliberately replaces the normal lookup. A pin names an exact file, never a
   tree or a stem: the base tree holds two different ibuprofen drawings, and a tree-only rule returns
   the wrong one. A missing pinned file is `pin-missing`, never a fall-back. A pin is judged by where
   its path resolves: one whose symlinks lead out of its tree, or into `Translated_IS`, is
   `pin-invalid`.
5. **The normal lookup** — for each edition in `editionPrecedence` order: its exact names in
   `SOURCE_EXTS` order, then a case-and-punctuation fold within that edition (`_normkey`, which never
   strips `_img`). An ambiguous fold (two differently named files in one edition folding onto the
   basename) yields no candidate from that edition: the lookup moves on to the next edition, and if
   nothing resolves the figure is reported as not found, not refused.

Every table's keys are matched after the same fold, and `tools/lib/figure-config-validate.js` (run by
`npm test`) checks every entry. A table that is not an object (a string, a list, a number) stops
`sources.py` in both its modes, naming the table; it is never read as an empty one. An entry lands in
the commit that acts on it; **run that validator locally before a pin's buy**
(`npx vitest run tools/__tests__/figure-config-validate.test.js`), because CI runs only after the money
is spent.

## Where the translated file goes

Nowhere in this directory. The repo already has the mechanism, and it predates this
experiment: put `<basename>_IS.<ext>` in `books/<slug>/media/`, run
`node tools/generate-image-mapping.js --book <slug>`, then re-inject and re-render.
`01-source/` is never touched and no `src` is hand-edited. See CLAUDE.md
§ *A translated figure is a file in `books/<slug>/media/`*.

A figure listed in `retiredFigures` is never mapped: the generator names its translated copy and
skips it, so restoring the file cannot bring its row back. Retire a figure with
`tools/retire-translated-figure.js`, never by deleting its mapping row by hand — the generator
re-adds the row of any figure that is not in `retiredFigures` whose translated copy is still in
`media/`.

## EPS inputs

OpenStax supplied PDF for most figures and **EPS for the rest**. Convert first — the
rest of the pipeline is identical, and the translation keys come out the same:

```bash
gs -q -dNOPAUSE -dBATCH -dSAFER -sDEVICE=pdfwrite -dEPSCrop \
   -sOutputFile=figure.pdf figure.eps
```

Verified on a synthesised EPS only (no real OpenStax EPS was available). Making it work
required three parser fixes for producer differences — see FINDINGS.md; all three failed
**silently**, producing a plausible picture rather than an error.

## The pipeline

### The driven chain — what `tools/figure-run.js` runs, once per figure

```
figure-prepare.py <artwork> --basename <b> --out <dir>
        └─► <dir>/  <b>.pdf  runs.json  meta.json  blocks.json
                    artwork.{pdf,png,svg}  prepare.json
translate-blocks.mjs --book <slug> --out <dir>          ◄── the ONLY stage that spends money
        └─► <dir>/translations-api.json
  ── the driver writes the SIDECAR here, books/<slug>/figure-text/<b>.is.json, and it does so
     BEFORE composing, so a compose that fails cannot lose a translation already paid for ──
figure-compose.py --out <dir> --translations <sidecar>   ◄── reads the SIDECAR, not translations-api.json
        └─► <dir>/translated.svg  +  <dir>/compose.json   ◄── the verdict is the FILE
publishFigureSvg()          — called IN-PROCESS by the driver, not spawned
        └─► books/<slug>/media/<mapped name>
```

🔴 **A chapter-wide run MUST give every figure its own output directory, or each figure
translates from whichever was extracted last** — a correct-looking translation of the wrong
picture. Two mechanisms, deliberately: **`--out <dir>`** to the entry points above, and
**`FIGTEXT_OUT=<dir>` in the environment** to the underlying single-figure stages they spawn
(`figure-compose.py`'s own docstring says why the two differ). `_deps.py` binds `OUT` **by value
at import**, so `FIGTEXT_OUT` must be set in the parent *before* the child starts, and the
directory's parent must already exist.

⚠️ **Read each tool's usage from its own header docstring, not from here.** Neither node tool has
a `--help`: `--help` is in neither `figure-run.js`'s nor `translate-blocks.mjs`'s `KNOWN_FLAGS`, so
both print `Unknown argument: --help` and **exit 2** (verified by running them). The two Python
wrappers are argparse and do have one.

⚠️ **`figure-compose.py`'s exit code is not the verdict — `compose.json` is.** `compose.py` keeps
the English for any key it cannot match, says so only on stdout, and exits 0.

### The manual single-figure route — on the shared `out/`

Still the debugging route, and what `check.py` is for. It writes into `out/`, so it processes
one figure at a time.

```
figure.pdf ──extract.py──►  out/runs.json     positioned text runs
           ──strip-text.py─►  out/artwork.png   artwork with the text removed
translations.json ─┐
                   ├compose.py──► out/translated.png
out/runs.json ─────┘         └──► out/control.png   (--control: re-injects the ENGLISH)
                                          │
published.jpg ──check.py──────────────────┴──► out/overlay.png
```

| file | role |
|---|---|
| `readlayer.py` | 🔴 **the READ layer** — a pdfplumber/pdfminer adapter producing positioned runs; it descends into `/Form` XObjects and decodes `/Encoding /Differences` and `/ToUnicode`. **This is what `extract.py` calls.** Its interface contract is owned by `read_layer_accept.py`'s module docstring, not restated |
| `pdftext.py` | ⚠️ **the SUPERSEDED hand-written content-stream parser, not on the live path.** Kept as the **baseline arm** for `census.py`, `text-coverage-census.py`, the bake-off scripts and `read_layer_accept.py` — so a change here moves a baseline, never the reader |
| `figtext.py` | grouping into blocks/lines, alignment detection — pure geometry |
| `blockkey.py` | the ONE block-key derivation — what is bought, what keys the sidecar, what the editor sees. Every consumer imports it; there is no second copy |
| `extract.py` | stage 1 — PDF → `runs.json` + font/page metadata (the CLI and on-disk seam over `readlayer.py`) |
| `strip-text.py` | stage 2 — remove `BT..ET`, drop Illustrator private data, render artwork |
| `compose.py` | stage 3 — lay text back. A block kept in English (never sent, no translation, or a reply identical to what was sent) is drawn **run-exact** — every run at its source origin, size, rotation, fill and face; only a genuine translation is laid out. `--control` keeps every block, so it is a faithful redraw of the source (§C140 ①) |
| `check.py` | stage 4 — diff against the published raster, write an overlay |
| `figscripts.py` | the source of a translated label's formula formatting — which runs are sub/superscripts or italic, and where that formatting lands in the translated (possibly editor-edited) value. Pure; `compose.py` draws the result (§C140 ②) |
| `figcontainers.py` | what a translated label sits in — `box`, `cell` or `open` with its free space — detected per block at compose time from the text-stripped artwork. Never raises; a failure is an `open` container whose `why` names it (§C140 ③). A box that holds more than one label is a shared box, laid out as a `cell` with each label centred on its own source centre (§C140 '6', M7, ruling R-2a) |
| `figlayout.py` | the layout decision for a translated label — line partition, size, anchor, displacement and the named overflow — from a caller-supplied width function. Pure (§C140 ③, R9, R13) |
| `numloc.py` | Icelandic number separators for labels drawn in English (`26.98` → `26,98`). Runs only on source run text, never on a value that may already be localised — it is not idempotent (§C140 ⑨) |
| `figcolour.py` | the ONE text-fill → RGB conversion, the way poppler draws DeviceCMYK, DeviceRGB and DeviceGray, so a label's black matches the artwork's (R14) |
| `svgfix.py` | the post-`pdftocairo -svg` artwork pass — owns that call's argv (`-noshrink -nocenter`, R15), collapses cairo's blend-mode lerp so a browser can load the artwork, and measures the reference cost `figure-prepare.py` warns on (§C140 ⑫) |
| `figrings.py` | the §C140 ⑩ soft-mask ring: locate every image-backed mask (following cairo's `feImage` blend chains, without which a blend-carrying figure reports 0 masks), the frozen `edgeline` statistic, the **interventional** gate, and the heal that gate authorises. The byte signature alone is NOT the decision — it false-positives on 8 of the 9 candidates in the artwork `pdftocairo` derives from this corpus's source PDFs (measured 2026-09-15; the committed brain SVG has carried the heal since) |
| `figure-rings.py` | CLI over `figrings.py` — `census` (no browser), `gate` (needs a before/after render pair), `heal` (heals nothing without a gate report, and refuses to write inside `books/`) |
| `test_figrings.py` | tests both, every planted negative paired with a positive through the same path, plus corpus anchors with a non-vacuity control |
| `census.py` | survey a directory of figure PDFs: live text? substitutable font? prose vs verbatim? |
| `svgout.py` | emit SVG: vector artwork + real `<text>` + a woff2 **subset** of the figure's own font |
| `render-check.mjs` | rasterise a figure in Chromium **inside `<img>`** — the only rendering a reader ever sees. ⚠️ **On the DRIVER path since §C140 ⑩** (`figure-run.js` renders artwork twice to judge a soft-mask ring), so it resolves playwright rather than hard-coding a path, and its `<img>` height stays fractional against a ceil()ed viewport — rounding both rescales the picture by 0.14 % and walks a user-unit-keyed measurement off its target |
| `sources.py` | resolve a figure basename to its authoritative source across the two edition trees |
| `test_sources.py` | tests that resolver, including a control that reverses the precedence |
| `test_figtext_blank_lines.py` | pure: a source line that draws only U+0020 (the next row's indent space) is no line of its own - `figtext.visual_lines` folds it, `visual_ink` carries the geometry, and the alignment decision stays on the unfolded lines (§C140 '6', M2) |
| `test_compose_blank_lines.py` | the same end to end on a planted copy of FoodLabel's purple cell: `more is` drawn as one line at its source origin, and [USER]'s one-line bullets drawn instead of refused (§C140 '6', M2) |
| `test_column_pitch.py` | pure, on real runs and pre-M4 decide records: a centre-guessed single-line label takes the left or right of its source text column (`figcontainers.column_side`), and a label drawn on the source's own line count is drawn on the source's rows (`figlayout.decide`); grid-coincidence, centre-veto, same-size, first-run-size, column-minimum, strict-majority, margin-before-column, threshold, line-count, descending-row, box, blank-line and gate-off controls (§C140 '6', M4) |
| `test_figlayout_rows.py` | pure, with a fake width and containers derived from the source frame: a cell label on the source's own line count is admitted on the source's rows when the lead-based glyph box misses the pad budget, and drawn on them; a short token ending in `)` after an earlier `(` (`(228 g)`; presence, not bracket balance) may end a line and never starts one, while an enumerator `a)` still binds forward; row-count, clamp-interval, pitch, box, blank-line, one-line-source, margin and gates-off controls, and rule (E) unchanged (§C140 '6', M3) |
| `test_figlayout_anchors.py` | pure, with a fake width: at the chosen count n == n_src >= 2 a label is cut where a token the MT carried verbatim marks a source row boundary (`(`, a list marker, a digit or symbol token opening a line; `)`, `:` or `,` closing one), matched by ordinal; an anchored cut may override R9 and (A) at that cut only, and may shrink the size but never the count (rulings R-3, R-4, R-6); gate-off, whole-line, no-texts, infeasible-set and already-on-rows controls (§C140 '6', M1) |
| `test_sourceboxes.py` | `sourceAlignedBoxes` (figure-text.config.json, ruling R-5c2): the stdlib `sourceboxes.py` (table, entry, hand-off file); figcontainers' SOURCE BOXES switch on a lone and a shared box, by value, with the switch-off and cell/open controls; figure-compose.py verify()'s contract (an entry that reaches no box is refused); end to end on a planted boxed label (drawn at the source x, centred without the file, byte for byte with a null reason, another figure's file refused, --control never reads it) and on the held path (a refused held label is not reported) (§C140 '6', R-5c2) |
| `labelplacements.py` | `labelPlacements` (figure-text.config.json, figure register ㉓): draws one named label of one figure line for line where its entry says. Stdlib only: the table, an entry's shape, the hand-off file `figure-compose.py` writes, splitting the value, and the layout `compose.py` draws. Nothing is adjusted; what cannot be drawn as written refuses the figure |
| `test_labelplacements.py` | the same, by value: every refusal by name, each alignment with and without `at`, the page edge, `figure-compose.py`'s contract, and end to end on a re-planted fixture, where an empty table draws byte for byte as no table |
| `test_compose_anchors.py` | end to end on a planted three-line label: compose.py hands figlayout the visual source lines' text, so `Kjarni (11 róteindir, 12 nifteindir)` is drawn on its source rows (with a precondition that the cut differs without it); `--anchor-exclusions` (figure-text.config.json `anchorExclusions`, ruling R-20) draws the base cut and reports `anchorExcluded`, an empty file draws byte for byte as no flag, a file for another figure is refused; plus the stdlib `anchorexclusions.py` and `figconfig.py` (the one config parse) (§C140 '6', M1 + R-20) |
| `test_figcontainers_sharedbox.py` | pure, on planted pages and blank images: a stroked box that holds another block's source line is a shared box on the cell path, so a heading over its body and three labels side by side draw without overprinting, each centred on its own source centre; `SHARED_BOX_ALIGN` is `'center'` (ruling R-2a), `None` restores R2 and `'source'` hands M4's column rule `index` and `blocks`; a label alone in a box, a neighbour outside it and a neighbour rotated 2 degrees are controls (§C140 '6', M7) |
| `test_figsym_faces.py` | real figures, end to end (needs the four STIX faces): Systemqw's kept STIX Italic U, q, w and its laid-out q, w are drawn in FigSym italic, one renamed FigSym italic face, while Δ and = stay FigSym normal; HeatMeas's STIX Italic from TrueType objects stays FigIS and is reported `unverified-object`; plus an AST guard that no drawing module reads an `M5_`/`M6_` gate from the environment, by a literal name or one computed from a leading literal (the scratch's `'M5_' + r`), with planted controls (§C140 '6', M6, rulings R-12 and R-13) |
| `test_figlayout_subfloor.py` | pure, with a fake width: a label the source set below the 7.5 pt floor may shrink to `SUB_FLOOR_RATIO` (0.8) x its source size, on the 0.25 pt ladder with the unrounded floor appended (`size_steps`), and one that misses there is drawn at that floor and named (R5); box, open and M1-anchored-shrink cases through `decide`'s production default; at-the-floor, 9 pt, fits-at-source and `SUB_FLOOR_RATIO = 1.0` (the ladder before R-16) controls (§C140 '6', ruling R-16, amending R4/R5) |
| `test_compose_explicit_breaks.py` | an LF in a translated value is the editor's explicit line break: `figtext.explicit_lines` (pure: words per line, counted after the R3 joint elision, and every refusal by name - `arc`, `empty-line`, `edge-space` with a CR among them, `invisible-line` with spaces set aside, `line-count` above the block's visual source lines, `break-at-joint`); `figlayout.decide`'s explicit route (pure, fake width: the lines as typed, the largest size at which every line fits - a box or cell its true width budget, an open label b_i then b_ii at each size - else the floor named; first source baseline at the source pitch, a box centred, a cell clamped; P1v and M1 never apply); compose.py end to end on a planted fixture (a break drawn from the first source baseline at the block's mean source pitch - a three-line block's two-line break too, never its first gap - and reported in `explicitBreaks`, refusals drawn as the spaced value and named in `explicitBreakErrors`, a formula's subscript kept, an anchor-excluded key, an identity value with an LF named `run-exact`, an LF on a translated arc named `arc`, and `figure-compose.py` refusing the figure); and `verify` (§C140 '6', ruling R-5a) |
| `test_compose_report_keys.py` | the '6' report keys: pure, `figlayout.report_entries` (a `source-breaks` entry when M1 was honoured, with `shrunkFromPt` after an R-3 shrink; a `source-rows` entry when M3 drew the label on the source rows; both, or neither) and `figlayout.below_source` (an R-16 shrink below a sub-floor source size, never R4's above the floor); end to end on a planted three-label figure (an M1 re-cut, an R-16 shrink in a box, an M3 source-rows label in a filled cell), compose-report.json `relaid` / `belowSource`, both per-label stdout tokens and the NOTEs, and figure-compose.py copying both, with `anchorExcluded`, into compose.json, an excluded key carrying no `relaid` entry, and no scratch `m6Layout` key in the report (§C140 '6', G8) |
| `artworkedits.py` | [USER]'s per-figure, operator-level edit of the STAGED artwork PDF (figure-text.config.json `artworkEdits`: `move-paths`, `move-edge`, `move-text` (dx and/or dy), `move-line-end`, `drop-form`, `outline-text`), applied by `figure-prepare.py` before `emit-blocks.py`, so every prepared file derives from the edited page; selectors are exact colour operands + page-space bbox, or text + origin; every path and line is re-measured after the rewrite, or prepare fails. `python3 artworkedits.py --inventory <out>/<basename>.pdf` prints each object's selector (§C140 '6', rulings R-15a/R-15a2) |
| `test_artworkedits.py` | on a generated page (a negative-width band, a circle under `cm`, an arrow shaft and head, one BT with Tm/Td/TD/T* lines): each op moves exactly what it selects, read back by pdfplumber as a second instrument; every refusal by name; the self-check catches a planted skipped compensation; determinism; `--inventory`'s selectors round-trip; and end to end through `figure-prepare.py --config` (runs.json moved, prepare.json's summary, a 1 pt-off selector and a repeated config key fail the figure, no entry leaves the staged PDF byte for byte) (§C140 '6', R-15a) |
| `masksupersample.py` | the soft-mask images `pdftocairo -svg` GENERATES for a figure with a figure-text.config.json `maskSupersample` entry (its factor 2, 3 or 4), redrawn at that many px/pt from the figure's own vectors and spliced into `artwork.svg` by `figure-prepare.py` after `strip-text.py`; everything else in the file stays byte-identical, and every gate fails the figure by name (§C140 B3; which figures may carry an entry is [USER]'s ruling B3c, in the campaign register) |
| `test_masksupersample.py` | on a generated page (three soft-masked fills, one at the page origin so its `<use>` gains a transform, and one source image): no entry touches nothing; with one, only the grown `<image>` elements and their `<use>` transforms change, read back by a second instrument (the result normalised against the base, mask density composed through the referencing element); each gate refuses its planted violation beside the unplanted control; end to end through `figure-prepare.py --config` |
| `emit-blocks.py` | the MT stage's input — `runs.json` → `out/blocks.json`, marking which blocks to send |
| `translate-blocks.mjs` | the **paid** MT stage — `out/blocks.json` → `out/translations-api.json`, one request per **distinct block key** (a repeated label is bought once; the multiplicity stays in `blocks.json`, per R-13) |
| `translations.json` | ⚠️ **placeholder probe text, NOT a translation** |
| `figure-prepare.py` | **driver entry point** — one artwork file → one `--out` directory, plus the summary integers `tools/lib/figure-classify.js` classifies on. A wrapper because `emit-blocks.py` has no `__main__` guard and spawns `extract.py` by a relative path |
| `figure-compose.py` | **driver entry point** — composes from a `--translations` sidecar and writes `compose.json`, a verdict comparing key **multisets**. Exists because `compose.py` keeps the English for an unmatched key and still exits 0 |
| `make_fixture.py` | regenerates `fixtures/fixture_figure.pdf`, the read-layer positive control. Imports nothing from this tree on purpose, so the fixture cannot drift with the code it tests |
| `read_layer_accept.py` | the acceptance harness that **judges** a read layer (baseline vs candidate, three-valued outcome) and owns the read-layer interface contract. It ships no reader |
| `text-coverage-census.py` | five-way census over one stated population — every `<image src>` basename a book's CNXML references, resolved through `sources.py`. `extract.py`'s view vs poppler's; a disagreement is the finding |

**§C140 ⑦ — glyphs the read layer repairs.** A few MathematicalPi fonts in the corpus carry a
`/Differences` encoding using Mathematical Pi's own glyph names (`H11034`, `H11002`, `H9261`) with no
`/ToUnicode` map; pdfminer cannot map those names and silently keeps the base WinAnsi character for the
code, so `readlayer.py` reads `°` as `8` and `−` as `2`. `figglyphs.py` owns the one repair table
(`GLYPH_REPAIRS`), consulted inside `readlayer._prepare` for a character whose font entry carries
unmapped glyphs. **An entry is added only with a raster confirming what the glyph actually is** — what
other Mathematical Pi H-numbers mean is not known, and a name absent from the table, or one that is
ambiguous within its font, is left as pdfminer's own `(cid:c)` placeholder and fails closed through the
existing undecoded-hold path — held, never drawn, never bought — rather than shipping the wrong
character. Measured, frozen: [`evidence/2026-09-16-c7-build/`](evidence/2026-09-16-c7-build/README.md).

## Running it

`pdfplumber`, `pikepdf`, `pycairo`, `Pillow` and `numpy` are **not** repo dependencies — this is an
experiment. Install them wherever you like and point `FIGTEXT_PYLIBS` at it:

```bash
cd experiments/figure-text-translation
python3 -m pip install --target=./pylibs pdfplumber pikepdf pycairo pillow fonttools brotli numpy
export FIGTEXT_PYLIBS=./pylibs
PDF=~/dev/repos/CNX_Chem_01_01_SciMethod.pdf

python3 extract.py     "$PDF"
python3 strip-text.py  "$PDF" --svg   # --svg also writes out/artwork.svg, which compose.py --svg READS
python3 compose.py --control --svg    # redraw the English run-exact -> out/control.png + out/control.svg
python3 check.py ../../books/efnafraedi-2e/01-source/media/CNX_Chem_01_01_SciMethod.jpg --control
python3 compose.py               # then the Icelandic
python3 compose.py --svg         # SVG output (the settled format - REGISTER.md item 5)
node render-check.mjs out/control.svg out/browser.png   # render it as a reader would
```

⚠️ **`pdfplumber` is the one it is easy to leave out** — `pylibs/` already happens to contain it,
so everything works here without it ever being declared, and on a clean box `extract.py` dies at
`readlayer.py`'s `import pdfplumber` on the *first* command above. It brings `pdfminer.six`,
`pypdfium2` and the crypto stack with it. ⚠️ **No CI workflow runs any of this Python**, so a
broken install line goes red on a human's machine and nowhere else.

✏️ *Amended 2026-10-02: the paragraph below is history. Since §C140 ㊼ (`829206a8c`), a ring gate
that cannot run (a missing numpy included) makes the run's verdict **needs a human**, not
`VERDICT ok`. The figure is still published unhealed, so the prerequisite below still stands.*

🔴 **`numpy` is the other one, and its failure is QUIETER: the driver does not go red at all.**
`figure-run.js`'s ring gate (§C140 ⑩) spawns `figure-rings.py`, whose `census` needs no numpy
but whose `heal` and `gate` import it lazily — so on a `pylibs/` without it the census finds the
candidate, the heal dies on `ModuleNotFoundError`, the step **fails closed**, and the run prints
`VERDICT ok` with the ring left in the published figure and one warning line. Measured
2026-09-15 on the first local-box run (`evidence/2026-09-15-c10-local-run/`); the `pylibs/` that
built the gate had numpy and did not travel, because `pylibs/` is gitignored. **Before any
`figure-run.js` run, `FIGTEXT_PYLIBS=./pylibs python3 test_figrings.py` and
`FIGTEXT_PYLIBS=./pylibs python3 test_figsym.py` must each print `ALL PASS`** — `test_figrings.py`'s
heal tests are the cheapest detector for this, and `test_figsym.py` is the one for the STIX font below.

`pdftocairo` (poppler-utils) must be on `PATH`.

🔴 **The STIX font (§C140 ⑥a, '6' M6) is a local prerequisite too, and it is never committed.** A kept run
the source drew in `STIXGeneral-Regular` - or in `STIXGeneral-Italic`, `-Bold` or `-BoldItalic` from a
Type 1 font object - and a styled character from such a run inside a translated label, are composed in a
renamed subset of the matching official STIX 1.1.0 face. **Four files, one directory:**
`STIXGeneral-Regular.otf` is read from `$FIGTEXT_STIX_FONT` if it is set, else from
`~/.cache/namsbokasafn-figtext/stix-1.1.0/STIXGeneral-Regular.otf`, and `STIXGeneral-Italic.otf`,
`STIXGeneral-Bold.otf` and `STIXGeneral-BoldItalic.otf` must sit **beside it**, under those names — there
is no second variable. Where to download each and the sha256 each must match are in `figsym.py`
(`FACES`, `FONT_SOURCE_URL`), not restated here. Without the exact file a figure needs, compose
**refuses** that figure (`figsym.FontUnavailable`, which `figure-run.js` reports as `failed-compose`) and
composes every other figure as before — and `--dry-run` cannot warn you, because it composes nothing.
`test_figsym.py`'s check 1a fails on a box without the Regular file, and its check 6a on a box without
any of the other three.

### The MT stage — it costs money, and `--book` is not optional

```bash
node translate-blocks.mjs --book efnafraedi-2e --dry-run   # blocks, chars, ISK, glossary line
node translate-blocks.mjs --book efnafraedi-2e             # then spend — into the shared out/
```

⚠️ **`--out <dir>` is optional here and mandatory under a driver.** Without it this stage reads
and writes the shared `out/`, which is fine for one figure and wrong for a chapter — see
*The driven chain* above.

```bash
node translate-blocks.mjs --book efnafraedi-2e --out /tmp/fig-042
```

🔴 **THE FIGURE MT LEG SENDS NO GLOSSARY — by default, and by [USER] ruling 2026-09-06 (§C133).**
A pre-flight invariant builds every block's wire options *before* the first paid request and
refuses the whole run (`glossary-on-the-figure-wire`, exit 2) if any of them carries one. It is an
inversion rather than a deletion, so the leg is never silently ungated. `--no-glossary` is accepted
as a **no-op**, kept only so callers that still pass it are not rejected as typos.

⚠️ **`--book` is still REQUIRED, and it selects nothing.** It names the run in `api-run.json` —
provenance — and keeping it mandatory keeps a driver's per-figure spawn self-describing.

⚠️ **The invariant proves the *absence* of a glossary; it says nothing about quality.** Figure text
is labels and captions — short, fragmentary, often a single noun — which is where a flat
context-free map does its worst work. Consistency with the body text is the editor terminology
assistant's job (`docs/plans/2026-09-06-editor-terminology-assistant.md`), not this leg's.
▶ **Do not re-derive the gate this replaced** ("send the glossary, or refuse"): REGISTER.md
measured it UNSATISFIABLE — 11 of 14 blocks would carry one, so a refuse-if-any rule refuses every
ordinary run. The account is in § *⚖️ [USER] RULINGS 2026-09-06* ② there.

⚠️ **Always `--dry-run` first.** It prints the cost estimate *and* the glossary status line,
so the decision to spend is made while looking at what would actually ride the wire.

### Composing a figure that has a committed sidecar, and publishing it

`compose.py --translations <path>` accepts a book's **committed sidecar**
(`books/<slug>/figure-text/<basename>.is.json`) directly — it reads `.blocks`, so a sidecar and a
bare `translations.json` are both valid input.

```bash
SIDE=../../books/efnafraedi-2e/figure-text/CNX_Chem_01_06_TempScales.is.json
python3 compose.py --svg --translations "$SIDE"          # -> out/translated.svg
node ../../tools/publish-figure-svg.js --sidecar "$SIDE" # -> books/.../media/<mapped name>
```

**The composer stops at `out/`.** Publishing is the second command, and it is JS on purpose:
the translated filename comes from `image-mapping.json` (so `DEFAULT_SUFFIX` is never restated)
and `composedHash` is stamped there, beside `computeRenderHash`. **Nothing in this Python tree
hashes anything** — pinned by `tools/__tests__/figure-text-sidecar.test.js`.

The publisher **refuses** rather than guessing, and writes nothing when it refuses:

| refusal | meaning |
|---|---|
| `basename-mismatch` | `out/` holds a different figure than the sidecar names — re-run `extract.py`/`compose.py`, or point `--sidecar` elsewhere. **This is the guard that matters:** it stops figure A's artwork being published under figure B's translations. |
| `unmapped` | no `image-mapping.json` entry — run `generate-image-mapping.js` first |
| `no-svg` | `compose.py --svg` has not been run |
| `bad-sidecar-path` / `no-sidecar` | the path is not a `books/<slug>/figure-text/*.is.json`, or the file is malformed |
| `unsafe-output-name` | the `image-mapping.json` entry names an `outputName` that escapes `media/`. A published figure is a flat file in the book's `media/`; nothing may be written outside it |
| `sidecar-moved` | ⚠️ **not reachable from this CLI.** The vintage check is opt-in and the CLI deliberately passes no `expectedRenderHash`, because a human running the composer by hand leaves this process no way to know which blocks it was given. `figure-run.js`, which composes and publishes in one breath, is what asks |

⚠️ **`--svg` and `--meta` also exist** and both default into this directory's shared `out/`. Pass
them when the figure was composed somewhere else — a driver's per-figure `--out` directory, say.
Read the usage line in `publish-figure-svg.js`'s own CLI block; there is no `--help`.

⚠️ **Publishing REPLACES a reader-visible file, and that is intended.** The figures already in
`books/<slug>/media/` came from a June test run that had no editorial surface and shipped as MT
preview; replacing them with output an editor can review is the point. They are all git-tracked,
so `git checkout -- books/<slug>/media/` is the restore — the tool writes no `.bak`.

⚠️ A sidecar nobody has approved has no `renderHash`, so nothing is stamped and the renderer
badges the figure `mt-preview`. That is the ordinary case: publish the MT, review it afterwards.

Python tests here are plain scripts, **not** run by `npm test` or CI (both are node-only):

```bash
python3 test_figtext_normalise.py
```

⚠️ **The oracle must be the 200 dpi jpg** — the one in `books/*/01-source/media/`.
OpenStax also ship a 72 dpi version of every figure; that is a different asset and
`check.py` will refuse it on a size mismatch. Nothing in this pipeline needs it.

## Census first, always

```bash
python3 census.py <dir-of-pdfs> --json census.json
```

Chapter 1 measured: **31 of 36 automatable**, 4 photographs with no text, and 1 whose
Type0/CID font the **then-current** parser could not read. ⚠️ **That last bucket is
baseline-vintage: the shipped read layer decodes `/Type0` through `/ToUnicode`** — see
[READ-LAYER-ACCEPTANCE.md](READ-LAYER-ACCEPTANCE.md) § C1b for the measurement. `census.py`
still reads through `pdftext.py` on purpose, so **its verdicts describe the OLD reader** and
are never evidence about the new one ([TEXT-COVERAGE.md](TEXT-COVERAGE.md) says so in its own
banner). All Liberation fonts — nothing proprietary.
Of 811 text blocks only **285 are prose**; the other 526 are formulas, numbers and unit
symbols that **must never be sent to the MT**. See FINDINGS.md.

## ⚠️ Read the overlay, never the percentage

`check.py --control` is the whole method. Re-injecting the figure's **own English**
makes the published jpg a true oracle: any disagreement is our defect.

⚠️ **Since §C140 ① (2026-09-13) `--control` draws every block run-exact**, so a disagreement now
isolates **artwork and rasteriser** defects. It no longer exercises the wrap / anchor / shrink
path that lays out a translation — and no translations file can either, because a reply
token-equal to its English is drawn run-exact too. Layout work on translated labels (§C140 ③)
needs its own switch. Design record:
[`docs/superpowers/specs/2026-09-13-c140-e-run-exact-kept-text-design.md`](../../docs/superpowers/specs/2026-09-13-c140-e-run-exact-kept-text-design.md).

It found four real defects that the translated output could never have shown, because
with different text you cannot tell misplacement from "that is how it lays out".
**The scalar hid every one of them** — fixing all four moved the pixel count
3.00 % → 2.70 %, because antialiasing between two rasterisers swamps layout error,
while the overlay changed completely. Compare
[`evidence/02-control-before-after-fixes.png`](evidence/02-control-before-after-fixes.png).

## evidence/

Frozen record of what was measured, committed on purpose. Everything under `out/` is
generated and gitignored.

- `01`, `04`, and the top half of `02` were produced by the **naive first
  implementation** and cannot be regenerated by the current scripts. That is the
  point — they are the before-picture.
- `08` came from a **synthesised** EPS (`pdftops -eps` of this figure, round-tripped
  through ghostscript), **not** a real OpenStax EPS. Do not cite it as proof that
  OpenStax's own EPS files work.

## Licence and attribution

`CNX_Chem_01_01_SciMethod` is from **OpenStax Chemistry 2e**, held here under
**CC BY 4.0** (`books/efnafraedi-2e/book-config.json`, obtained 2026-01-19 — see
[docs/provenance/openstax-cnxml-licence-provenance.md](../../docs/provenance/openstax-cnxml-licence-provenance.md)).
The images in `evidence/` are derivatives of that figure and carry the same licence
and attribution requirement. The scripts are MIT, like the rest of `tools/`.

⚠️ **The source PDFs must not be placed in `books/*/01-source/`** — that tree is
READ-ONLY and sits inside the source-refresh policy's closed write set. When the full
set arrives it needs its own tree and a provenance record of receipt date and terms.
