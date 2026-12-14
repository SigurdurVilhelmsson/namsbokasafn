# 2026-12-10, round 3: the evidence behind the B1c, B8 and B11 rulings

[USER] ruled four more items of the chemistry release's decision list on 2026-12-10:

- B1c: extend;
- B8: retire, with a recompose logged as future work;
- B11a: the vefur cap;
- B11b: retire CHCl3 and hydronium.

The campaign register's entry of that day records the rulings. This folder holds the measurements that informed
them, and the ones taken while acting on them (§1, §4, §5), on the branch `feat/chem-release-rulings-2026-12-10`. The
earlier rounds' evidence is in `../2026-12-10-release-actions/` and its siblings.

| Section | What it checks | Ruling it supports |
|---|---|---|
| §1 `b1c-openstax-width/` | openstax.org draws the 68 untranslated `scaled-down` drawings at 0.6 × min(natural, box) | B1c: the sizing rule extended to untranslated rasters |
| §2 `b8-bar-census/` | AmmonDeriv's bar, a census of all 709 translated copies for such bars, and two copies it surfaced that lose content | B8: retire AmmonDeriv's copy; a new item for the two |
| §3 `b11-content-scale/` | how far each translated drawing's content sits from OpenStax's under B1b, and why | B11a (cause 1) and B11b (cause 2) |
| §4 `render-check/` | the whole-book render after B1c and the three retirements changed exactly what two blind predictions named | B1c, B8 and B11b as built |
| §5 `b11a-vefur/` | the vefur cap on the 70 drawings inside paragraphs and table cells, in print and on tap-to-zoom, and a white ground for those and 26 bare images | B11a as built; B11a-td, B7 × B11a, B11a-zoom and the ground, still open |

Nothing here was bought and nothing called a model: 0 ISK. The instruments are read-only. The scripts are kept
**as they were run**, so they carry the absolute path of the vefur checkout whose Playwright they loaded (the
`createRequire` line). Adjust that path to re-run. Tools: Chromium through Playwright, Node 22, and Python 3 with
Pillow where a script imports it.

## 1. `b1c-openstax-width/`: openstax.org draws an untranslated `scaled-down` drawing at 0.6 × min(natural, box)

B1b sizes a translated copy outside a figure the way openstax.org draws its original. B1c asked whether the same
rule holds for the 68 untranslated `scaled-down` media outside figures, so that the renderer may apply it to their
own pixels. This was measured **before** the rule was written.

- **Method.** `os-media.mjs` (committed at `../2026-12-10-release-actions/b1b-openstax-width/scripts/os-media.mjs`,
  run unchanged) found each drawing on openstax.org by the CNXML media id OpenStax keeps on
  `span[data-type=media]`. It measured at desktop (1280×900, device scale 1) and phone (390×844, device scale 2).
  - `targets-68.json` lists the 68 drawings, taken from `cnxml-inline-media.json` in the folder above.
  - `targets-68-ctl.json` adds B1b's control row.
  - `os-68.json` holds the raw rows.
  - `check_os68.py` reads each original's pixel size from the book's `01-source/media` (PNG, JPEG with its EXIF
    orientation, GIF) and compares the drawn width with *f* × min(*natural*, *box*). It writes
    `os-68-verdicts.json`.
- **Controls.**
  - B1b's control, `2-exercises` `fs-idm179141440`, reproduces: 390 of 650 px at desktop.
  - Every element found holds exactly one `<img>`.
  - Its `naturalWidth` equals our original's pixel width in every row.
- **Results.** All 67 drawings found draw at 0.6 × min(natural, box) within 1.5 px at both widths.

  | Placement | Rows | Capped by the box (desktop / phone) |
  |---|---|---|
  | in an example | 23 | 9 / 15 |
  | in a table cell (appendix H 15, appendix I 5) | 20 | 1 / 20 |
  | in a section | 11 | 4 / 11 |
  | in a list item | 7 | 0 / 1 |
  | in a problem | 4 | 1 / 4 |
  | in a paragraph, in a module's content | 2 | 2 / 2 |

  - The box is the element OpenStax caps the drawing against: `div.body`, `section`, `li`, a problem container,
    or, for a table cell, the `td` itself.
  - One drawing, `CNX_Chem_20_01_ex1_11_d_img.jpg` (`20-1-hydrocarbons`, `fs-newsolutiond`), has no element with
    that id on OpenStax's current page. B1c gives it the same rule.
- **Blind spots.**
  - OpenStax's boxes come from its own layout. The reader's boxes differ, table columns especially.
  - So the width attribute reproduces OpenStax's width wherever the drawing is narrower than its box. Where it is
    not, the reader's CSS decides, which is B11a's vefur rule.

## 2. `b8-bar-census/`: AmmonDeriv's bar, the census, and two copies that lose content

- **The census.** `bars.mjs` writes `bars.json`; the method is in its header.
  - It drew every translated copy and its original at 600 px on a white canvas. It counted "bar lines": columns
    (or rows) where at least 85% of the pixels are near-black.
  - It ran over all 709 copies, before this branch retired three of them, with 0 load errors.
  - Control: each original drawn against itself differs by 0 in all 709 rows.
- **The rule flags 10 copies**: their bar-line counts differ from the original's by 4 or more, in either
  direction. Each was drawn beside its original (`pairs.mjs`, `pairs/`) and looked at.
  - **AmmonDeriv (18.5):** 39 dark columns at its left edge (x 0–38) where its original has none. This is the bar
    (B8).
  - **CuCN2⁻ (15.2) and Oxistatra (19.1): the original has lines the copy lacks.**
    - CuCN2⁻'s copy has lost the square brackets and the 1− charge of [Cu(CN)₂]⁻.
    - Oxistatra's copy has lost the table's row rules and iron's 6+ (`superseded/stack-oxi-fe.png`).
    - Both copies are drawn from first-edition vectors: `text-coverage-efnafraedi-2e.json` gives `edition:
      first-edition`, and neither figure is in the updates tree. The published 2e pictures were updated after those
      vectors were drawn.
    - Live serves the June copies (34402e8a6). The files live serves match them by sha256 (`8f55e1577635…` and
      `484a11154c80…`), and they lose the same content. `superseded/triple-*.png` shows the original, live's copy
      and this branch's copy, left to right.
    - This is a new decision item for [USER]: B12 in the release's decision list (off-repo), and figure register ㉒.
      ✏️ *2026-12-11: [USER] ruled B12, retire both, and it is built on this branch; its checks are in
      `../2026-12-11-b12-retirements/`.*
  - **The other 7 are complete.**
    - CellPhone: the photo's phone body draws darker.
    - HeatTrans2, Question7h, AgBr and Exercise2b: line weight only.
    - OrbDiaSh2d and OrbDiaSh2e: cropped tighter than their originals, so at the same width their lines draw
      heavier.
  - ✏️ The release's decision list (off-repo) first said, under B8, that this census "finds only this one". That held
    only for a dark block the original lacks, judged by eye; the rule itself flags 10. It is corrected there.
- **AmmonDeriv's size.** `ammon-ink2.py`, run on `b8-ammonderiv.png` (AmmonDeriv's row of the B11 sheet, cut by
  `../b11-content-scale/crop.py`), gives the structures' extent with the bar left out.
  - The structures span 332 px on OpenStax, 164 px under B1b (0.49) and 210 px at print size (0.63).
  - The bar is each copy's first ink run: 19 px under B1b, 27 px at print size.
  - `ammon-ink.py` is the first attempt. Its bar test (dark in more than 80% of the box's rows) did not find the
    B1b bar. It is kept as run.
- **Blind spots.**
  - The census sees only dark lines running nearly the full height or width. Content lost anywhere else is
    invisible to it.
  - It found CuCN2⁻ and Oxistatra only because their losses include such lines.
  - 558 of the 706 copies mapped after this branch's retirements are drawn from first-edition vectors.
    ✏️ *2026-12-11: 556 of 704 since B12's two retirements, both first-edition; the 558 and 706 are from before B12.*
  - Rendering each copy beside its published original is the instrument that has found every known case of this
    class.

## 3. `b11-content-scale/`: how far each drawing's content sits from OpenStax's, and why

- **The framing check.** `framing.mjs` writes `framing.json`. It covers the 356 translated copies outside figures
  that B1b sizes.
  - It draws the original and the copy at 600 px each, and takes the bounding box of dark pixels (luminance < 140)
    and of non-white ones (< 245).
  - Control: the original drawn against itself gives a ratio of exactly 1.000.
- **The content scale.** `content-scale.json` computes r = (copy's dark width ÷ original's dark width) × (width B1b
  draws the copy at ÷ width OpenStax draws the original at). That is the content's drawn size relative to
  OpenStax's under B1b. `r_print` is the same at print size.
  - r reproduces from `framing.json` in all 356 rows.
  - `content-scale-corrected.json` recomputes each drawing's width with the wrapper it has on the rendered pages
    (`wrappers.json`) instead of its CNXML placement. One value moves: `CNX_Chem_20_01_ex1_18b`, which renders in a
    capped block, goes from 1.435 to 0.998.
- **The bands.** Each row's distance is m = max(r, 1/r) − 1, banded with upper-inclusive bounds: ≤ 10%, ≤ 25%,
  ≤ 50% and > 50%.
  - The corrected file as it stands gives [323, 17, 11, 5]. Its AmmonDeriv row reads 1.01 because the bar counts as
    ink.
  - With AmmonDeriv at 0.49 (§2), it gives [322, 17, 11, 6].
  - vitC sits at exactly 0.80, so on the 25% boundary it falls in the ≤ 25% band.
- **The outliers.** `flags.json` holds the 48 copies whose ink width or frame aspect differs from the original's:
  |ink − 1| > 0.10 or |aspect − 1| > 0.07. `material.json` holds the 21 of them that are 0.20 or more off on either,
  to two decimals.
  - Both sets reproduce from `framing.json`. The computation that wrote them, like the correction above, was not
    kept as a file.
- **The sheets.**
  - `sheet3.mjs` draws each material outlier at a 720 px column three ways: OpenStax's, B1b's and print size. It
    writes `sheets/b11-sheet-{1,2,3}.png`.
  - `rows.py` finds the sheets' row rules.
  - `crop.py` cuts the review page's pictures: `img/` here, and `../b8-bar-census/b8-ammonderiv.png`.
- **What the copies say.** `labels.py` writes `labels.json`: the Icelandic each B11 candidate carries, from its
  sidecar or, without one, from its SVG text. CHCl3's text is C, Cl and H, and hydronium's is +, H, N and O.
  Retiring those two loses no Icelandic.
- **The wrappers.** `wrappers.py` writes `wrappers.json`.
  - It covers every `<img>` outside figures on the release pages at 1e74200a0, before B1c: its wrapper, its width
    attribute and its CNXML class.
  - It also records what a 60% cap on `span.scaled-down` would shrink at container widths of 784, 720, 318 and
    254 px.
  - B11's cause 1 and B1c's split between blocks and paragraphs come from it.

## 4. `render-check/`: the render changed exactly what two blind predictions named

After B1c (e0be4a644), the three retirements (14a0ad3ce) and the re-inject (91dec3c0c), all 23 chapter keys of
`mt-preview` were rendered from the worktree root, then `generate-glossary` and `generate-index`. The glossary did
not change. `index.json` changed only its timestamp, which was restored.

**The prediction.** Two agents predicted, independently, which `<img>` the render would change. They worked while
it ran and never saw its output or the B1c code; each was given the rule only.
- The CNXML route (`cnxml-route/`) read the 149 modules of `03-translated/mt-preview` and the originals' pixel
  sizes. It wrote one prediction per media, keyed by its id.
- The page route (`page-route/`) read the pre-render pages through `git show 91dec3c0c:` only, matched each `<img>`
  to its CNXML media, and wrote one prediction per changed `<img>`.
- Their transcripts were checked afterwards for a working-tree read of `05-publication`, and there was none: every
  page read went through `git show` or `git ls-tree` at the pinned commit. That check left no file.

**The check.** `compare_render_b1c.py` takes every changed page under `05-publication/mt-preview/`. It splits both
the `HEAD` copy and the new one into `<img>` and `<figure>` open tags and the text between them. The tag scan
respects quoted values, so a raw `>` inside an attribute cannot cut a tag short. The text between tags must be
identical. Every changed tag must be an `<img>` whose change both predictions name, at the same values, and every
predicted change must happen. Anything else is a failure.

`compare.json` records:
- 20 pages changed;
- 71 `<img>` changes, both routes predicting the same 71:
  - 68 untranslated `scaled-down` rasters resized to 0.6 × their own width (§1's 68);
  - the three retired drawings, each now pointing at its OpenStax `.jpg`, at the same rule's size:
    - CHCl3 195 × 83;
    - hydronium 585 × 206;
    - AmmonDeriv 337 × 114;
- 0 failures, no other file changed and nothing added.

What does **not** change, and how each route saw it:
- Question3a on chapter 2's exercises page, an untranslated JPEG that carries B7's `scaled-down-30`, keeps its
  325 × 24. The page route named it; the CNXML route implies it, because its rule takes `scaled-down` only. The
  renderer puts it in the same `<span class="scaled-down">` as a `scaled-down` drawing, so a rule keyed on the
  page's wrapper would have resized it.
- The 8 JPEGs with 200 dpi EXIF fields are sized by their pixels, as browsers size them, not by their density. Six
  of them (oxydiflor2, NOsingle, NODouble, LiClstrctr, acetate, ammonia) are among the 71 that change.

The render commit records the shell checks that go with it:
- 0 references to the three retired `_IS` names remain in `03-translated/` or in any page;
- 0 raw `[[` before and after;
- the slug maps did not change;
- the 705 translated copies the pages reference are byte-equal to their `media/` copies.

**Blind spots.**
- This answers *did exactly the predicted things change*, never *is this right*. Rightness rests on §1 for the
  sizes and on the rulings for the choice of picture.
- It reads HTML pages only.
- The published `_IS.svg` copies of the three retired drawings stay under `05-publication/` until the post-release
  prune.

## 5. `b11a-vefur/`: the B11a cap, measured in the reader

B11a was built in vefur on the branch `fix/reader-inline-scaled-down-cap`, stacked on
`fix/reader-print-and-layout` (#471), as three commits:
- 0e02758, the cap as ruled: `span.scaled-down img` joins the rule that caps `.media-inline.scaled-down img` at 60%;
- 04617a4, separable: in a table cell the drawing keeps its own size up to the cell's width (B11a-td);
- 7c22e32, separable: a white ground for drawings inside a paragraph or a table cell.

The measurements below were made on the first versions of these commits, 1e2f465, 08f94a3 and a2e12ed (the files
keep those names). The branch was then rewritten before it was pushed, after a review: corrected comments and
messages, a 1 px tolerance in the e2e tests' box checks, and the ground rule and its unit test moved away from the
exemption's, so that each separable commit reverts cleanly. Their CSS rules are unchanged, and the rewritten tip's
widths measure exactly as a2e12ed's did: all 2,100 width rows equal, in every field (`measure-final-7c22e32.json`).
The ground was not measured again: its rule is unchanged apart from its place in the file, and it moved past only
two rules, both of which set only `max-width`.

The pages measured are this branch's render (0088379f7), synced into a vefur worktree, built and served with
`vite preview`.

**The widths.** `measure.mjs` measures each of the 70 `span.scaled-down` drawings on the 9 pages that hold them, at
1280, 414, 390, 375, 360 and 320 px. It writes `measure.json` with three variants: as built before the cap (V0), the
cap (V1) and the cap with the cell exemption (V2), the last two injected as a `<style>` and both measured in the dark
theme too.
- The same run on the built commits: as built, 1e2f465 equals the injected V1 (`measure-commit1.json`) and a2e12ed
  equals V2 (`measure-final-a2e12ed.json`), in all 420 rows within 0.05 px.
- `analyse.py` joins each drawing to its CNXML class and to OpenStax's drawn width at 1280 and 390 px, and writes
  `analysis.json`. Its inputs are `measure.json`, `cnxml-inline-media.json` and `os-media.json` from
  `../2026-12-10-release-actions/b1b-openstax-width/`, and §1's `os-68.json`; it reproduces byte for byte from those
  committed copies.

What the widths show:
- **B7.** efni writes a paragraph's `scaled-down-30` drawings as `span.scaled-down` too, so the cap reaches all 22
  of them, and vefur cannot tell them apart.
  - At 1280 px none moves.
  - At 414 and 390 px only Question3a moves: 294 → 176.4 px and 270 → 162 px.
  - At 375, 360 and 320 px all 22 move. The other 21 go from 156 px to 153, 144 and 120 px.
  - The cap only narrows them. They are wider than OpenStax's to begin with: 21 of the 22 draw at 1.6 times
    OpenStax's width at 1280 px and 1.76 or 1.7 times at 390 px.
- **Cause 1.** At 390 px ICETable5 goes 294 → 176.4 px (OpenStax 176.4) and notiso1 and notiso2 go 270 → 162
  (OpenStax 183). At 1280 px: 602 → 432 (OpenStax 418.2) and 600 → 441.6 (424.8).
- **The other 24 `scaled-down` paragraph drawings with an OpenStax width.**
  - At 1280 px only ICETable4 moves, 600 → 432 px (OpenStax 418.2). The other 23 already draw at OpenStax's width.
  - At 390 px all 24 move, from 1.11–1.67 times OpenStax's width to 0.91–1.0 times.
  - The remaining gap is our phone column: 270 px wide in an exercise, where OpenStax's drawn width ÷ 0.6 gives
    296.
- **Table cells**, all 20 in appendices H and I:
  - at 1280 px, without the cap 19 draw at OpenStax's width within 1 px, and hydrazoic acid at 1.26 times it;
  - with the cap 14 do, and six draw at 0.60–0.81 of it: appendix I's four amines (91.2 px against 118–152),
    oxalic acid (149.8 against 184.8) and hydrazoic acid (149.8 against 198.6);
  - at 390 px the cap is the closer one, at 1.08–1.47 times OpenStax's width against 1.46–2.45.
- **No loop, and the variants agree where they should.**
  - The cap never narrows a box: 0 of 420 rows.
  - Outside table cells V1 and V2 agree in all 300 rows; in cells V2 equals V0 in all 120.
  - The dark theme's V1 equals the light theme's in all 420.

**Tap-to-zoom (B11a-zoom), computed, not rendered.** vefur's lightbox opens only for an image rendered over 100 px
both ways (`figureViewer.ts`). `zoom.py` takes the widths above and each image's height/width attributes in the
release's HTML (vefur keeps the aspect ratio: Tailwind's preflight, which app.css imports, sets
`img { height: auto }`), and writes `zoom.txt`. Every one of the 420 rows finds its image there, with the same width
attribute.
- At 390 px and below the cap takes five of the nine span drawings that pass the test below it: C4H6 on page 8.1
  and Exercise 6a, 6b, 7a and 7b on chapter 12's exercises page.
- At 414 px three of ten lose it (Exercise 6a and 6b, and ICETable5); at 1280 px none of fifteen.
- Without the exemption: eight of nine at 390 px and below, six of ten at 414 px and two of fifteen at 1280 px.
- At 320 px, two of those five, Exercise 6a and 6b, are 100.5 px tall before the cap: over the test here, but a
  browser compares whole pixels and may read 100, and then they never opened at 320 px and it is three of seven there.
  `zoom.txt`'s last section lists every row within a pixel above the test; these two are the only ones.
- A review after the measurements found this, so it is computed from them; no browser tapped the drawings.

**Print.** `print-measure.mjs` measures each drawing as built and with an injected rule that restores the 100% cap.
Both print files were measured on the cap as ruled, the stylesheet then committed as 1e2f465.
- The `/print` chapter pages are laid out under screen media at A4's content width (627 px), as vefur's PDF
  generator lays them out. There the cap applies, as it already did between paragraphs. In the five chapters
  measured, 26 drawings narrow: chapter 2 one, chapter 3 none, chapter 12 four, chapter 14 two and chapter 20
  nineteen (`print-measure.json`). Every drawing there wider than 60% of its box narrows.
- A reader page printed from the browser does not get the cap. The run at 718 px under print media
  (`print-measure-718.mjs`, `print-measure-718.json`) shows it: 8 drawings there are wider than 60% of their box
  (6 in chapter 20's exercises, 2 in appendix H's cells), and none narrows. The run at 1280 px
  (`print-measure.json`) cannot show it, because none of its drawings is wider than 60% of its box.
  - The rule that lifts it is app.css's print block, `img { max-width: 100% !important }` (vefur bda3a44).
    `print-probe.mjs` listed the matching rules; its output was not kept.
  - That rule also lifts the cap on drawings between paragraphs, so it predates B11a. It was not changed.
- The appendix page the PDF prints, `/print/efnafraedi-2e/vidauki/`, at 627 px under screen media
  (`print-vidauki.mjs`, `print-vidauki.json`, measured on a2e12ed's build with the exemption injected away and with
  no cap at all): all 20 drawings sit in table cells (258 px wide in appendix H, 152 px in appendix I). With the
  exemption all 20 draw as they did before B11a. Without it six shrink to 60% of their cell: hydrazoic acid
  257.7 → 154.6 px, oxalic acid 185 → 154.6, and appendix I's four amines 118–152 → 91.2.
  - The script does not record the build it measured (its `at` field is never set). The original file's time,
    18:37 UTC, comes before the rewrite's first commit at 19:01 UTC, and a2e12ed and 7c22e32 have the same CSS rules.
- No reader reaches either `/print` page with this release. No page links them; vefur builds its PDFs with a
  separate command and its deploy leaves `downloads/` out (`scripts/deploy-excludes.js`); and on 2026-12-11 live's
  `/downloads/efnafraedi-2e/manifest.json` returned the app's HTML page, not a manifest, so the reader shows no
  PDF button. The print route a reader has is the browser's own (Ctrl+P), above.

**The ground.** `ground/ground-measure.mjs` captures each of the 96 images a2e12ed matches, at 1280 px in both
themes: the 70 above, 17 bare images in a paragraph and 9 in a table cell.
- Each image is captured as built and with its ground forced transparent, which is the state before the commit.
  Table-cell images are captured a second time with the pointer on them, which hovers their row too, in the light
  theme.
- `ground/ground-analyse.py` compares the pairs and writes `ground/ground.json`.
- Dark theme:
  - 62 drawings, all SVGs, are line art on a transparent background. Without the ground the dark page fills at
    least 70% of each box the count reaches (Question4, whose white artwork covers part of its box; 84% or more
    for the others); with it they sit on white, changing by 224–233 levels.
  - Over them the page shows through 2,375,738 pixels before the commit and none after. That is a lower bound: the
    three on even table rows sit on a translucent tint, which the count leaves out.
  - Four more SVGs paint their own ground and change only at a few semi-transparent edge pixels: C4H6 (103 pixels,
    by up to 62 levels), and Ex100602, ICETable5 and ICETable1 (at most 276 pixels, by at most 5). The page shows
    through 5 pixels at their edges, the same before and after.
  - The other 30 do not change: 29 JPEGs, and ICETable13, which paints its own white ground.
- Light theme:
  - The page is `rgb(247, 244, 239)`, so the ground shows as a lighter box behind the same 62 drawings: 16 levels
    off the page and 6 on an even table row (`rgb(249, 249, 249)`). A hovered odd row takes app.css's tint,
    `rgb(253, 246, 232)`, 23 levels from white by the CSS; the capture measured 20 there, because its pointer sat on
    the image, which hovering also fades to 0.9 opacity.
  - Ex100602's pair reads 241, because its two screenshots were taken a pixel apart vertically. Aligned by one pixel,
    its largest difference is 25 levels, at one pixel, and only 4 pixels differ by more than 20: as in the dark
    theme, only edge pixels change (`ground/ground-extra.py`, `ground/ground-extra.txt`).
  - One of the 62 paints white artwork of its own: chapter 10's Question4, the drawing B2 recorded as not reached.
    Without the ground its molecules sit in white squares on the warm page.
  - The count looked for pure white (≥ 253) in the light control screenshots (`ground/ground-extra.py`): of the 62,
    only Question4 paints any, 12,608 of its 228,160 pixels. The page and its boxes are never that bright, so only
    the drawing can paint it.
- `ground/pairs/` holds five before/after pairs: notiso1, Question4 and appendix H's chemform1 in the dark theme,
  and Question4 and Ex100602 in the light theme. The screenshots themselves are kept off-repo; `ground-extra.py`
  reads them.

**Blind spots.**
- Chromium only, at one device scale. The ground was measured at 1280 px only.
- OpenStax's widths are those §1 and the round-2 evidence measured, at 1280 and 390 px. Where the cap moves B7's
  drawings, at 375 px and below, there is nothing to compare with.
- The white-artwork count would miss an off-white one.
- On `/print` five chapters and the appendix page were measured.
- Tap-to-zoom is computed from the widths and the attributes; nothing tapped a drawing.
