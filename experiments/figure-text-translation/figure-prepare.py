#!/usr/bin/env python3
"""Turn ONE artwork file into ONE output directory, and say enough about it for the
classifier to decide what to do with it.

    python3 figure-prepare.py <artwork-path> --basename <b> --out <dir> [--config <path>]

Writes into <dir>: `<b>.pdf` (the staged artwork, after `artworkEdits`), `runs.json`,
`meta.json`, `blocks.json`, `artwork.pdf`, `artwork.png`, `artwork.svg`, and `prepare.json`.

`artworkEdits` (§C140 '6' R-15a; artworkedits.py, figure-text.config.json `_artworkEdits`):
[USER]'s per-figure edit of the staged page is applied right after staging, before any
child reads it, so every file above derives from the edited page. A figure with no entry
is not touched, and its prepare.json carries no `artworkEdits` key; one with an entry
carries the per-op summary. The policy config is read for EVERY figure (figconfig.load),
so a config that cannot be used - unreadable, or a key repeated at any depth - fails every
figure's prepare, as it fails every figure's compose. `--config` is for tests: the driver
(tools/figure-run.js) never passes it, so the shipped config is what runs.

`maskSupersample` (§C140 B3; masksupersample.py, figure-text.config.json `_maskSupersample`):
after strip-text.py has written `artwork.svg` and the empty-file and ruling (W) checks have
passed, the soft-mask images pdftocairo GENERATED for a figure with an entry are redrawn at
the entry's factor px/pt from the figure's own vectors and spliced into `artwork.svg`, which
is otherwise left byte-identical. A figure with no entry is not touched, and its prepare.json
carries no `maskSupersample` key; one with an entry carries the report (factor, grown,
unchanged, the box and ink tolerances used, the <mask> count before and after).
`--config` reaches it as it reaches `artworkEdits`, and an entry that cannot apply fails
the figure by name.

Exit 0 on success INCLUDING zero blocks (a text-less vector is a real corpus state, not a
failure); 1 on failure, with `{"error": ..., "warnings": []}` in prepare.json; 2 on a
usage error.

WHY A WRAPPER AND NOT A LIBRARY
-------------------------------
`emit-blocks.py` has no `if __name__ == '__main__'` guard - it reads `sys.argv[1]` at
module scope - so it can only be driven as a subprocess. It also spawns `extract.py` by a
RELATIVE path with no `cwd=`, so both children must be started with `cwd=HERE`, and the
artwork path handed to them must be ABSOLUTE. The driver that calls this tool stands
wherever the operator does.

WHY `--basename` IS REQUIRED
----------------------------
`meta['source']` is the path the reader was GIVEN, and `tools/publish-figure-svg.js`
(`basenameFromMeta`, :60-68) cross-checks its basename against the sidecar key, refusing
`basename-mismatch`. That refusal happens AFTER the figure has been paid for. Two real
populations mismatch if the source file's own stem is used: the 7 ch04 `.eps` figures
(whose staged temp had a random name) and the 9 hashed ch03 figures, where the CNXML
basename `CNX_Chem_03_02_moles-6296` resolves to a file called `CNX_Chem_03_02_moles`.
Staging the artwork as `<out>/<basename>.pdf` and reading THAT makes `meta['source']`
carry the CNXML basename by construction, for every input format at once.

⚠️ CONSEQUENCE, so nobody reads it as a defect: because this tool stages `.eps`/`.ai`
itself, `readlayer.read` has nothing left to stage and `meta['staged']` is **False** on
an EPS figure. `prepare.json`'s own `source` is the ORIGINAL artwork path;
`meta.json`'s `source` is the staged PDF. They differ on purpose.

WHY THE THREE HOLD-REASONS ARE COUNTED SEPARATELY
-------------------------------------------------
`blocks.json` carries one boolean per block, `send`, and `figtext.sendable` collapses
THREE independent reasons into it: the block is verbatim (a formula - identical in
Icelandic), its own text did not decode (buying it buys mojibake), or a font it draws
with is missing from meta.json (the plumbing is broken). The classifier has to tell
"there is no text to translate" from "there is text we could not read" - the first is
`copied-textless` and costs nothing, the second is a read-layer regression - and one
boolean cannot express that. So they are counted here, from the same `blocks.json` the
spend decision was written into, using the SAME predicates imported from the same
modules. Never re-implemented: `looks_verbatim` from `figtext`, `_looks_undecoded` from
`readlayer`, `is_subset` from `extract`.

`missingFontBlocks` is the RESIDUE and cannot be anything else: `sendable()` is
`not verbatim and not undecoded and not missing_fonts`, so a block that is held while
being neither verbatim nor undecoded is held by `missing_fonts`. It is computed as a
residue rather than directly because `blocks.json` records no per-run font. The residue
going negative would mean `emit-blocks.py` marked a block sendable that these predicates
call held - i.e. the two have drifted - and that is raised, not rounded away.
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent          # never process.cwd() - repo rule

# Self-bootstrap, copied from text-coverage-census.py:17-19. pdfplumber and fontTools are
# NOT on this box's system path; `os.environ.setdefault` is the half that reaches the
# SPAWNED children, which is the half a wrapper needs.
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE / 'pylibs'))
os.environ.setdefault('FIGTEXT_PYLIBS', str(HERE / 'pylibs'))

import pikepdf                                  # noqa: E402  - after the bootstrap
from _deps import read_content                  # noqa: E402
import svgfix                                   # noqa: E402
import artworkedits                             # noqa: E402  - §C140 '6' R-15a
import masksupersample                          # noqa: E402  - §C140 B3

# ⚠️ deliberately NOT `from _deps import OUT`. This tool never reads the shared output
# directory; it passes FIGTEXT_OUT to its CHILDREN and computes its own paths from
# --out. `test_figtext_out.py`'s OUT_IMPORTERS pin records that decision.

STAGED_EXTS = ('.eps', '.ai')

# A bare filename, and nothing that could reach outside --out. This value becomes a path
# segment, and it arrives from a CLI flag.
#
# 🔴 THE CLASS IS MEASURED AGAINST THE CORPUS, NOT HAND-PICKED - THE HAND-PICKED ONE
# REFUSED A REAL FIGURE AND COST A WHOLE CHAPTER. Without `()` this pattern rejects
# `CNX_Chem_11_02_Fe(NO3)3_img` (efnafraedi-2e ch11, m68781), which RESOLVES to real
# artwork - so the driver never filters it as `unresolved`, argparse exits 2 before
# `main` writes any prepare.json, the figure is filed `failed-prepare`, and ch11 can
# never reach `VERDICT ok` on any run.
#
# MEASURED over `tools/lib/figure-enumerate.cjs` on both kept books, every chNN +
# appendices: 56 chapters, 3,311 figures, and the ONLY characters outside `[A-Za-z0-9._-]`
# anywhere in the population are the `(` and `)` of that one basename. The first character
# stays `[A-Za-z0-9]` (measured leads: 0, A, C, O) - that is what refuses a leading `-`,
# which the NEXT tool would read as a flag, and a leading `.`, so `.` and `..` are refused
# whole. Parentheses cannot reach outside `--out`: they are not separators, every spawn on
# this path is an argv array with no shell, and nothing downstream builds a regex or a glob
# from a basename.
#
# ⚠️ DO NOT WIDEN THIS BY GUESSING THE NEXT TIME EITHER. The corpus-wide pin is
# `tools/__tests__/figure-enumerate.test.js` ("figure-prepare.py's basename guards, against
# the corpus they must admit"); it reads this literal out of this file, so re-run it and let
# it name what is actually missing.
SAFE_BASENAME = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._()-]*$')

# `strip-text.py` saves the de-texted artwork as OUT/'artwork.pdf' and renders
# OUT/'artwork.png' and OUT/'artwork.svg' beside it, so a figure called "artwork" would
# have its staged source and its stripped output be the same file.
RESERVED_BASENAMES = {'artwork'}

# Path-painting operators. `sh` (shading) paints too. `n` is DELIBERATELY ABSENT: it ends
# a path WITHOUT painting it, and its overwhelmingly common use is `W n`, the clipping
# idiom. MEASURED, not reasoned: of the 49 photographs in chemistry's no-text population
# that report paintOps 0, **29 carry at least one `n`** - so counting it would drop the
# `imageXObjects > 0 && paintOps == 0` rule from 49 of 71 photographs to 20 of 71.
PAINT_OPS = frozenset({'S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'sh'})

# 🔴 WHAT paintOps CAN AND CANNOT DO - MEASURED 2026-09-07 OVER ALL 895 RESOLVED
# CHEMISTRY FIGURES, BECAUSE THE PLAN'S CALIBRATION DID NOT REPRODUCE.
#
# The plan this tool comes from said: "Measured cleanly separable on ch04: 0 images /
# 13-31 paint ops for line art versus 1-20 images / 0-4 paint ops for photographs."
# Nothing in the repo produced a paintOps figure, so that could not be re-derived; it is
# now measured, and **neither range holds**. On ch04's 28 resolved figures:
#   image-free figures  paintOps [7, 11, 13, 14, 15, 15, 15, 19, 24, 24, 31, 41, 50, 312]
#   image-bearing ones  paintOps [0, 0, 0, 0, 0, 0, 0, 2, 2, 4, 12, 42, 94, 314]
# 7-312 against 0-314. The two distributions OVERLAP, so **no paintOps threshold
# separates line art from photographs**, and the "13-31 vs 0-4" reading is wrong in both
# halves. Do not tune the definition until it reproduces - the claim is what was wrong.
#
# What DOES hold, over the 79 figures where poppler finds no words at all - the
# population where the copied-photo / copied-textless split actually runs:
#   image-bearing (71): paintOps 0 on 49, 1-4 on 17, >=5 on 5, max 20
#   image-free     (8): paintOps 10 .. 2508, min 10, NONE at 0
# So `imageXObjects > 0 && paintOps == 0` is CONSERVATIVE: it selected 49 of the 71 and
# **never selected an image-free vector**. Every error is in one direction - 22
# photographs (31%) fall through to `copied-textless`, typically because a leader line
# or a panel rule is drawn over the photo (CNX_Chem_04_03_iodine: one image `Do`, plus
# 2 strokes and 2 fills). On ch04's own 10 zero-sendable figures the rule is right on 9.
# ▶ THAT ERROR COSTS NOTHING IN MONEY: both branches are `copied-*`, neither spends and
# both copy the artwork, so a mislabelled photograph is a reporting defect. It would be a
# spend defect only if a `copied-*` branch ever started buying.


class PrepareError(Exception):
    """A per-figure failure. Reported into prepare.json and exits 1 - never a traceback,
    because the driver reads the file, not the stderr."""


# ── the pikepdf counters ─────────────────────────────────────────────────────────────

def _scan_stream(source, owner_needed=False):
    """-> (paint_ops, has_text) for ONE content stream.

    `source` is a `pikepdf.Stream` or raw `bytes`. Bytes are wrapped in a throwaway Pdf
    because `pikepdf.parse_content_stream` refuses them, and `owner` MUST be a named
    local: an inline `pikepdf.new().make_stream(...)` drops the only reference to the Pdf
    the moment the expression ends and the stream dies with it. Same idiom, same reason,
    as `strip-text.py:77-84`.

    `has_text` is TOKEN-AWARE - a real `BT` operator, not the two bytes `BT`. ⚠️ THIS
    DIFFERS FROM `text-coverage-census.py:65`, WHICH BYTE-SCANS, and the difference is
    not drift: `BT` occurs by chance inside the FLATE payload of an inline image, which
    is why `strip-text.py`'s own strip had to become token-aware (measured: 8 such
    matches on 6 `.eps` figures). Expect this count to be LOWER than the census's on
    those figures. Inline images (`BI ... ID ... EI`) are one instruction and are never
    scanned for operators, which is the point.
    """
    owner = None
    if isinstance(source, (bytes, bytearray)):
        owner = pikepdf.new()
        source = owner.make_stream(bytes(source))
    paint, has_text = 0, False
    for instruction in pikepdf.parse_content_stream(source):
        if isinstance(instruction, pikepdf.ContentStreamInlineImage):
            continue
        op = str(instruction.operator)
        if op in PAINT_OPS:
            paint += 1
        elif op == 'BT':
            has_text = True
    del owner                       # explicit: nothing below may reference it
    return paint, has_text


def count_page_features(pdf_path):
    """-> {imageXObjects, paintOps, formTextXObjects, formXObjects, unparsableStreams}

    THE COUNTING UNIT, stated because two defensible units give different numbers:

    * `imageXObjects` and `formTextXObjects` count DISTINCT REACHABLE XObjects, keyed on
      `objgen`, not `Do` invocations. A form drawn three times counts once.
    * `paintOps` is summed over page 1's content stream plus each distinct reachable
      /Form stream, once each - so it is "paint operators present in the reachable
      artwork", not "paint operations executed when the page renders".
    * The walk is RECURSIVE through `/Resources/XObject`, with an `objgen` cycle guard.
      Depth 1 is not enough: `strip-text.py:170-175` measured nesting to depth 3, with 64
      of 817 in-scope figures deeper than 1, and `text-coverage-census.py:60-69` - the
      only prior implementation - stops at the page.
    * The page stream is read through `_deps.read_content`, which concatenates an ARRAY
      `/Contents`. The census's `pg.Contents.read_bytes()` raises on that shape; it is
      why 38 chemistry figures are bucketed `ours-crashes` and carry no counts at all.

    A stream that cannot be tokenised is NAMED in `unparsableStreams` and falls back to a
    byte scan for the text question only. Silence there would mean a form whose English
    may still be drawn, counted as clean.
    """
    imgs = forms = formtext = paint = 0
    unparsable = []
    seen = set()

    with pikepdf.open(str(pdf_path)) as pdf:
        page = pdf.pages[0]
        content = read_content(page).encode('latin-1')
        try:
            page_paint, _bt = _scan_stream(content)
            paint += page_paint
        except Exception as exc:                  # noqa: BLE001 - named, not swallowed
            unparsable.append(f'page content: {type(exc).__name__}: {exc}')

        def walk(res):
            nonlocal imgs, forms, formtext, paint
            xobjects = res.get('/XObject')
            if xobjects is None:
                return
            for _name, xobj in xobjects.items():
                objgen = xobj.objgen
                if objgen in seen:
                    continue
                seen.add(objgen)
                subtype = str(xobj.get('/Subtype', ''))
                if subtype == '/Image':
                    imgs += 1
                    continue
                if subtype != '/Form' or not isinstance(xobj, pikepdf.Stream):
                    continue
                forms += 1
                try:
                    form_paint, has_text = _scan_stream(xobj)
                    paint += form_paint
                except Exception as exc:          # noqa: BLE001
                    unparsable.append(f'{objgen}: {type(exc).__name__}: {exc}')
                    try:
                        has_text = b'BT' in bytes(xobj.read_bytes())
                    except Exception:             # noqa: BLE001
                        has_text = False
                if has_text:
                    formtext += 1
                sub = xobj.get('/Resources')
                if sub is not None:
                    walk(sub)

        res = pikepdf.Page(page).obj.get('/Resources')
        if res is not None:
            walk(res)

    return dict(imageXObjects=imgs, paintOps=paint, formTextXObjects=formtext,
                formXObjects=forms, unparsableStreams=unparsable)


# ── staging ──────────────────────────────────────────────────────────────────────────

def stage_artwork(artwork, out_dir, basename):
    """Put a readable PDF at `<out_dir>/<basename>.pdf`. -> that path.

    `.eps`/`.ai` go through ghostscript; anything else is copied. The copy is not
    ceremony: `strip-text.py:216` does `pikepdf.open(pdf_path)` on whatever it is handed
    and cannot open an EPS, and the de-hashed case needs the rename even for a PDF.
    """
    dst = out_dir / f'{basename}.pdf'
    if artwork.suffix.lower() in STAGED_EXTS:
        # Imported, never copied: readlayer's own comment says the two copies of this
        # argv must not drift, because a different -d flag is a different rasterisation.
        from readlayer import GS_ARGV
        result = subprocess.run(GS_ARGV + [f'-sOutputFile={dst}', str(artwork)],
                                capture_output=True, timeout=300)
        if result.returncode != 0 or not dst.exists() or dst.stat().st_size == 0:
            raise PrepareError(
                f'ghostscript failed on {artwork.name}: exit {result.returncode}: '
                f'{result.stderr.decode("utf-8", "replace").strip()[-300:]}')
    else:
        shutil.copyfile(artwork, dst)
    return dst


def run_child(script, staged, out_dir, extra=()):
    """Spawn one of the existing stages with its own FIGTEXT_OUT.

    `cwd=HERE` and an ABSOLUTE artwork path are both load-bearing - see the module
    docstring. The env is inherited, so `extract.py`, spawned in turn by
    `emit-blocks.py`, lands in the same directory.
    """
    env = dict(os.environ)
    env['FIGTEXT_OUT'] = str(out_dir)
    # A timeout, because the caller is an unattended driver walking a whole chapter: a
    # wedged `gs` or `pdftocairo` on one figure must become that figure's exit 1, not a
    # run that never returns. TimeoutExpired lands in main()'s generic handler and is
    # written into prepare.json like any other per-figure failure.
    result = subprocess.run([sys.executable, script, str(staged), *extra],
                            capture_output=True, text=True, env=env, cwd=str(HERE),
                            timeout=900)
    if result.returncode != 0:
        raise PrepareError(
            f'{script} exited {result.returncode}: '
            f'{(result.stderr or result.stdout).strip()[-600:]}')
    return result


# ── the report ───────────────────────────────────────────────────────────────────────

def classify_holds(blocks, meta):
    """-> (sendable, verbatim, undecoded, missingFont), a PARTITION of `blocks`.

    Precedence is verbatim, then undecoded, then missing-font, and it is the same
    precedence `emit-blocks.py:49-51` uses when it decides what to PRINT: a block that is
    both a formula and undecoded is a formula, and was never going to be bought.
    """
    from figtext import looks_verbatim
    from readlayer import _looks_undecoded

    sendable = verbatim = undecoded = missing_font = 0
    for block in blocks:
        text = block.get('english', '')
        is_verbatim = looks_verbatim(text)
        is_undecoded = (not is_verbatim) and _looks_undecoded(text)
        if block.get('send'):
            if is_verbatim or is_undecoded:
                raise PrepareError(
                    'emit-blocks.py marked a block sendable that figtext.looks_verbatim '
                    'or readlayer._looks_undecoded holds back - the spend gate and this '
                    f'report have drifted: {text!r}')
            sendable += 1
        elif is_verbatim:
            verbatim += 1
        elif is_undecoded:
            undecoded += 1
        else:
            missing_font += 1
    return sendable, verbatim, undecoded, missing_font


def build_warnings(meta, features):
    """Machine-readable, one string per fact, each carrying the word that names it.

    ⚠️ These are STRINGS, not bare font keys. A caller asking `any('subset' in w.lower())`
    - which the acceptance test does - can never be satisfied by a key like `PAGE/TT0`.
    The subset predicate is IMPORTED from extract.py: it is a TWO-signal function, and the
    one-signal `d['last'] < 200` form raises `TypeError` on every /Type0 font, because
    /Type0 carries /W and has no /LastChar at all (11 chemistry figures).
    """
    from extract import is_subset

    warnings = []
    fonts = meta.get('fonts') or {}
    warnings += [f'subset font {key}' for key, entry in sorted(fonts.items())
                 if is_subset(entry)]
    warnings += [f'undecodable font {key}' for key, entry in sorted(fonts.items())
                 if entry.get('decodable') is False]
    warnings += [f'unscoped font {key} ({count} run(s))'
                 for key, count in sorted((meta.get('unscoped_fonts') or {}).items())]
    if meta.get('color_warnings'):
        warnings.append(f"{meta['color_warnings']} unparsable colour operand(s); "
                        f"fills on this figure are unreliable")
    warnings += [f'unrecognised colour space {name} ({count})'
                 for name, count in sorted((meta.get('unknown_colorspaces') or {}).items())]
    warnings += [f'unparsable content stream {detail}'
                 for detail in features.get('unparsableStreams', [])]
    return warnings


def reference_cost_warnings(svg):
    """-> [] or ONE warning: artwork.svg's no-sharing reference cost above 2^REFCOST_WARN_LOG2.

    The shape-INDEPENDENT half of the blend-chain fix. `strip-text.py` collapses cairo's
    blend lerps by recognising cairo's exact output shape; if that shape ever changes the
    collapse matches nothing and the exponential chain ships silently. This depends on
    nothing but references, so it still fires. Measured with `svgfix.reference_cost`:
    exocytosis 2^116.4 uncollapsed, 2^12.2 collapsed; brain-ec0b and map2 2^4.2 (cost 18).

    A file that does not parse is a warning too, never a silent pass: this runs on EVERY
    figure, and prepare's exit code is not changed by it.
    """
    try:
        log2_cost, _depth = svgfix.reference_cost(svg.read_bytes())
    except SyntaxError as exc:                    # ElementTree.ParseError
        return [f'artwork.svg reference cost not computed ({type(exc).__name__}: {exc}) '
                f'(see svgfix.py)']
    if log2_cost > svgfix.REFCOST_WARN_LOG2:
        return [f'artwork.svg reference cost 2^{log2_cost:.1f} exceeds '
                f'2^{svgfix.REFCOST_WARN_LOG2} — a browser may never finish loading it '
                f'(see svgfix.py)']
    return []


def annotation_warnings(out_dir):
    """-> [] or ONE warning naming the page-1 annotations strip-text.py removed (§C161).

    A removal is expected (5 chemistry figures carry an editor's comment icon) but must not be silent, and
    the driver prints every warning for every outcome (`tools/figure-run.js`, "figure-prepare.py's
    WARNINGS"). strip-text.py writes annotations.json on EVERY run, so a missing file means the producer
    drifted: raised, never read as "nothing removed".
    """
    path = Path(out_dir) / 'annotations.json'
    if not path.is_file():
        raise PrepareError(f'strip-text.py wrote no {path.name}, so whether it removed an annotation '
                           f'from the artwork is unknown (§C161)')
    removed = json.loads(path.read_text()).get('removed') or {}
    if not removed:
        return []
    return ['annotations removed from page 1: '
            + ', '.join(f'{n} {s}' for s, n in sorted(removed.items())) + ' (§C161)']


# ── the artwork/text coordinate guard — ruling (W), 2026-09-15 ────────────────────────
#
# 🔴 WHY THIS REFUSES RATHER THAN WARNS. `prepare.json`'s warnings are ADVISORY - the driver
# prints them and carries on (`tools/figure-run.js`, "figure-prepare.py's WARNINGS") - and a
# displaced artwork has NO other detector: artwork.pdf and artwork.png are unshifted, so compose,
# figcontainers and every PNG check see true coordinates, and only the published SVG is wrong.
# A warning would therefore let the MT be PAID for a figure whose deliverable is misdrawn, and
# the first reader of the defect would be a human looking at the picture. A refusal costs
# nothing: prepare runs before any spend, the figure is filed failed-prepare, and the message
# names the cause.
#
# 🔴 WHY IT PROBES INSTEAD OF READING artwork.svg. There is no page-level transform in the file
# to read: cairo bakes the page transform into EVERY element's own `transform`, composed with the
# PDF's own `cm` operators (etheneBr: `matrix(0.992857, 0, 0, -0.992857, 196.13, 25.91)` on each
# path; sandwich: 309 of 6,257 matrices carry it, the rest are group-local). The page transform is
# only observable through a path whose PDF coordinates are KNOWN. So the guard re-runs the SAME
# argv (svgfix.pdftocairo_svg_argv) on a copy of artwork.pdf whose page dictionary - MediaBox,
# CropBox, Rotate, UserUnit, inherited or not - is untouched and whose content is one planted
# stroke through three points spanning the page, and checks cairo draws them at (x, page_h - y):
# the convention svgout.write_svg uses for <text>, with page_h = MediaBox[3] as readlayer reads
# it. What pdftocairo does to a page depends on the page's geometry and the argv, never on what
# the page draws, so the probe measures the transform artwork.svg was written with.
# ▶ It refuses a page GEOMETRY under which the probe's points land more than TRANSFORM_TOL_PT from
# (x, page_h - y) - not a list of dictionary keys, and not only a scale. Measured on planted variants
# of a real page (2026-09-15): /Rotate 90 or 180, a MediaBox origin off 0,0 (with or without a
# matching CropBox), and a CropBox that cuts the LEFT or TOP edge refuse (10 to 267 pt); a CropBox
# that cuts only the bottom or right, a CropBox LARGER than the MediaBox, and /UserUnit 2 pass
# (0.002 pt), as does a fractional page under the shipped flags (bare argv: 1.394 pt, refused).
# Corpus, same day: 0 of the 817 in-scope sources refuse - every page has origin 0,0 and no
# /Rotate but 0; the 19 PDFs whose CropBox differs from the MediaBox all have a LARGER one; the
# 280 EPS come out of gs -dEPSCrop at origin 0,0, Rotate 0, with no CropBox.
# ⚠️ A probe that cannot be READ refuses too (fail closed): the guard exists because nothing else
# can see this, so "could not tell" must not read as "fine".
TRANSFORM_TOL_PT = 0.01      # cairo's 1/256 fixed point reads 0.0008 pt on an exact page; the
                             # smallest real shift on the 34 is argon's 0.16 pt.
_PROBE_FRACTIONS = ((0.1, 0.2), (0.9, 0.2), (0.1, 0.8))
_SVG_NS = '{http://www.w3.org/2000/svg}'
_MATRIX_RE = re.compile(r'\s*matrix\(([^)]*)\)\s*')
_NUMBER_RE = re.compile(r'[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?')


def _probe_points(svg_bytes):
    """-> the probe stroke's points as the SVG draws them, or raise ValueError naming why not.

    Accepts the shape cairo writes for one plain stroke: exactly ONE stroked <path> outside
    <defs>/<clipPath>/<mask> (cairo adds a clip rectangle on some geometries, as a <path> inside
    a <clipPath>), `d` = M/L commands with six numbers, and `matrix(...)` transforms on it and its
    ancestors, composed. Anything else raises."""
    root = ET.fromstring(svg_bytes)
    parent = {child: node for node in root.iter() for child in node}

    def hidden(e):
        node = parent.get(e)
        while node is not None:
            if node.tag in (_SVG_NS + 'defs', _SVG_NS + 'clipPath', _SVG_NS + 'mask'):
                return True
            node = parent.get(node)
        return False

    strokes = [e for e in root.iter()
               if e.tag == _SVG_NS + 'path' and e.get('stroke') not in (None, 'none')
               and not hidden(e)]
    if len(strokes) != 1:
        raise ValueError(f'{len(strokes)} drawn stroked <path> elements in the probe, expected 1')
    path = strokes[0]
    d = path.get('d', '')
    if set(re.sub(_NUMBER_RE, '', d)) - set('ML \t\n,'):
        raise ValueError(f'probe path d={d!r} is not M/L only')
    nums = [float(v) for v in _NUMBER_RE.findall(d)]
    if len(nums) != 2 * len(_PROBE_FRACTIONS):
        raise ValueError(f'probe path d={d!r} does not carry {len(_PROBE_FRACTIONS)} points')

    matrix = (1.0, 0.0, 0.0, 1.0, 0.0, 0.0)
    node = path
    while node is not None:                       # innermost first: M = ancestor ∘ M
        t = node.get('transform')
        if t:
            m = _MATRIX_RE.fullmatch(t)
            parts = re.split(r'[\s,]+', m.group(1).strip()) if m else []
            if len(parts) != 6:
                raise ValueError(f'unrecognised transform {t!r} in the probe')
            a, b, c, dd, e, f = (float(v) for v in parts)
            A, B, C, D, E, F = matrix
            matrix = (a * A + c * B, b * A + dd * B, a * C + c * D, b * C + dd * D,
                      a * E + c * F + e, b * E + dd * F + f)
        node = parent.get(node)
    a, b, c, dd, e, f = matrix
    return [(a * x + c * y + e, b * x + dd * y + f) for x, y in zip(nums[0::2], nums[1::2])]


def artwork_transform_refusal(artwork_pdf, flags=None):
    """-> None if `pdftocairo -svg` (with `flags`; None = svgfix's shipped flags, read at call
    time) draws page 1 of `artwork_pdf` in the <text> coordinate system, else ONE refusal string.

    See the block comment above for why this probes, why it refuses, and which page geometries
    it refuses. Raises nothing it can turn into a refusal: an unreadable probe IS a refusal."""
    import math
    import tempfile

    with tempfile.TemporaryDirectory(prefix='figprep-probe-') as td:
        probe_pdf, probe_svg = Path(td) / 'probe.pdf', Path(td) / 'probe.svg'
        with pikepdf.open(str(artwork_pdf)) as pdf:
            page = pdf.pages[0]
            box = [float(v) for v in pikepdf.Page(page).mediabox]
            x0, y0, x1, y1 = box
            page_h = box[3]
            pts = [(x0 + fx * (x1 - x0), y0 + fy * (y1 - y0)) for fx, fy in _PROBE_FRACTIONS]
            ops = '0 0 0 RG 1 w ' + ' '.join(
                f'{x:.4f} {y:.4f} {"m" if i == 0 else "l"}' for i, (x, y) in enumerate(pts)) + ' S\n'
            # Geometry is the page DICTIONARY and stays; only what it draws is replaced. /Annots
            # goes because pdftocairo can draw annotation appearances, which would be a second
            # stroke the probe did not plant.
            page.obj.Resources = pikepdf.Dictionary()
            if '/Annots' in page.obj:
                del page.obj['/Annots']
            page.Contents = pdf.make_stream(ops.encode('ascii'))
            pdf.save(str(probe_pdf))
        argv = svgfix.pdftocairo_svg_argv(probe_pdf, probe_svg, flags)
        result = subprocess.run(argv, capture_output=True, text=True, timeout=120)
        if result.returncode != 0 or not probe_svg.is_file():
            return (f'artwork.svg transform could not be verified: the probe `{" ".join(argv[:-2])}` '
                    f'exited {result.returncode}: {result.stderr.strip()[-200:]}')
        try:
            got = _probe_points(probe_svg.read_bytes())
        except (ValueError, SyntaxError) as exc:  # ElementTree.ParseError is a SyntaxError
            return f'artwork.svg transform could not be verified: {exc}'

    worst = max(math.hypot(gx - x, gy - (page_h - y)) for (gx, gy), (x, y) in zip(got, pts))
    if worst <= TRANSFORM_TOL_PT:
        return None
    scale = (got[1][0] - got[0][0]) / (pts[1][0] - pts[0][0])
    return (f'artwork.svg transform is not the <text> coordinate system: '
            f'`{" ".join(argv[:-2])}` draws page point ({pts[1][0]:.3f}, {pts[1][1]:.3f}) at '
            f'({got[1][0]:.3f}, {got[1][1]:.3f}), expected ({pts[1][0]:.3f}, '
            f'{page_h - pts[1][1]:.3f}); worst {worst:.3f} pt, x scale {scale:.6f}, page '
            f'{x1 - x0:g} x {y1 - y0:g} pt. The artwork would be drawn displaced under '
            f'correctly placed labels (see svgfix.PDFTOCAIRO_SVG_FLAGS).')


def glyph_summary(meta):
    """-> (repairs, unrepaired, ambiguous) for prepare.json, summed over every font (§C140 ⑦).

    `repairs` carries the replacement from figglyphs so the driver can print `H11034 → °`
    without a second copy of the table.
    """
    import collections
    from figglyphs import GLYPH_REPAIRS

    def total(field):
        counts = collections.Counter()
        for per_font in (meta.get(field) or {}).values():
            counts.update(per_font)
        return sorted(counts.items())

    repairs = [{'glyph': n, 'to': GLYPH_REPAIRS[n], 'count': c}
               for n, c in total('glyph_repairs')]
    unrepaired = [{'glyph': n, 'count': c} for n, c in total('glyph_unrepaired')]
    ambiguous = [{'glyph': n, 'count': c} for n, c in total('glyph_ambiguous')]
    return repairs, unrepaired, ambiguous


def prepare(artwork, out_dir, basename, config_path=None):
    """-> the prepare.json payload. Raises PrepareError on a per-figure failure. `config_path` is the
    policy config whose `artworkEdits` entry (if any) is applied to the staged PDF and whose `maskSupersample`
    entry (if any) is applied to artwork.svg; None = the shipped one."""
    # 🔴 A STALE artwork.svg MUST NOT BE ABLE TO SATISFY THE CHECK AT THE END OF THIS
    # FUNCTION. `artwork.svg` has a fixed name, so a driver that reuses a directory - or
    # a retry after a failed run - could otherwise have prepare report success against
    # the PREVIOUS figure's artwork, and composition would then render the wrong
    # picture under this figure's translations. Nothing downstream could see it: the
    # file exists, is non-empty, and is valid SVG. Unlinking FIRST makes the check mean
    # "this run produced it" rather than "a file with this name is present".
    # ⚠️ pdftocairo currently always overwrites, so this cannot fire today - it is the
    # invariant that is being pinned, not a live bug.
    stale = out_dir / 'artwork.svg'
    if stale.exists():
        stale.unlink()

    if not artwork.is_file():
        raise PrepareError(f'artwork not found: {artwork}')

    staged = stage_artwork(artwork, out_dir, basename)
    # §C140 '6' R-15a: [USER]'s per-figure artwork edit, applied to the STAGED copy BEFORE any
    # child reads it, so runs.json, blocks.json and artwork.pdf/.png/.svg all derive from the edited page.
    # A figure with no `artworkEdits` entry is not touched (the staged bytes stay what stage_artwork wrote).
    try:
        edits = artworkedits.apply_for_figure(
            staged, basename, artworkedits.CONFIG_PATH if config_path is None else config_path)
    except artworkedits.ArtworkEditError as exc:
        raise PrepareError(f'artworkEdits refused: {exc}') from None
    run_child('emit-blocks.py', staged, out_dir)
    # `--svg` is not optional: `artworkSvgPath` must be non-null on success. A prepare
    # that returned 0 with a null svg path would classify as `translated`, the MT would
    # be PAID, and only then would composition fail on the missing input.
    run_child('strip-text.py', staged, out_dir, extra=('--svg',))

    blocks = json.loads((out_dir / 'blocks.json').read_text())
    meta = json.loads((out_dir / 'meta.json').read_text())
    sendable, verbatim, undecoded, missing_font = classify_holds(blocks, meta)
    features = count_page_features(staged)

    svg = out_dir / 'artwork.svg'
    if not svg.is_file() or svg.stat().st_size == 0:
        raise PrepareError(
            f'strip-text.py produced no usable {svg.name}. Composition reads this file, '
            f'so returning success here would buy a translation nothing can render.')
    # 🔴 Ruling (W): the artwork must be drawn in the coordinates the labels are placed in.
    # REFUSED, not warned - see the block comment above artwork_transform_refusal.
    refusal = artwork_transform_refusal(out_dir / 'artwork.pdf')
    if refusal:
        raise PrepareError(refusal)
    # §C140 B3: the figure's GENERATED soft masks redrawn at the entry's factor px/pt, in artwork.svg,
    # after the checks above and before anything below reads the file (reference_cost_warnings). A
    # figure-run recompose re-runs prepare in a fresh directory, so the table read here is what it sees.
    # A figure with no `maskSupersample` entry is not touched.
    try:
        masks = masksupersample.apply_for_figure(
            out_dir, basename, masksupersample.CONFIG_PATH if config_path is None else config_path)
    except masksupersample.MaskSupersampleError as exc:
        raise PrepareError(f'maskSupersample refused: {exc}') from None

    glyph_repairs, glyph_unrepaired, glyph_ambiguous = glyph_summary(meta)

    payload = {
        'basename': basename,
        # The ORIGINAL artwork, absolute. meta.json's `source` is the staged PDF.
        'source': str(artwork),
        'blocks': len(blocks),
        'sendable': sendable,
        'undecodedBlocks': undecoded,
        'verbatimBlocks': verbatim,
        'missingFontBlocks': missing_font,
        'glyphRepairs': glyph_repairs,
        'glyphUnrepaired': glyph_unrepaired,
        'glyphAmbiguous': glyph_ambiguous,
        # 0 means the reader saw NO text at all, which is a different fact from
        # "0 blocks survived grouping".
        'chars': meta.get('chars', 0),
        'artworkSvgPath': str(svg),
        'imageXObjects': features['imageXObjects'],
        'paintOps': features['paintOps'],
        'formTextXObjects': features['formTextXObjects'],
        'warnings': (build_warnings(meta, features) + reference_cost_warnings(svg)
                     + annotation_warnings(out_dir)),
    }
    if edits is not None:          # absent when no entry: an unedited figure's prepare.json is unchanged
        payload['artworkEdits'] = edits
    if masks is not None:          # likewise: absent when the figure has no maskSupersample entry
        payload['maskSupersample'] = masks
    return payload


def parse_args(argv):
    parser = argparse.ArgumentParser(
        prog='figure-prepare.py', description=__doc__.splitlines()[0])
    parser.add_argument('artwork', help='path to the figure (.pdf, .eps or .ai)')
    parser.add_argument('--basename', required=True,
                        help='the CNXML basename; the sidecar key this figure will get')
    parser.add_argument('--out', required=True,
                        help='this figure\'s own output directory (created if needed)')
    parser.add_argument('--config', default=None,
                        help='the policy config whose artworkEdits and maskSupersample to read '
                             '(default: figure-text.config.json beside this file; for tests)')
    # argparse exits 2 on an unknown flag and on a valued flag with no value, which is
    # the required behaviour - `tools/lib/parseArgs.js` silently DROPS unknown flags and
    # must not be imitated here.
    args = parser.parse_args(argv)
    if not SAFE_BASENAME.match(args.basename):
        parser.error(f'--basename must be a bare filename matching '
                     f'{SAFE_BASENAME.pattern}: {args.basename!r}')
    if args.basename in RESERVED_BASENAMES:
        parser.error(f'--basename {args.basename!r} collides with strip-text.py\'s own '
                     f'{args.basename}.pdf in the same directory')
    return args


def main(argv):
    args = parse_args(argv)
    # Resolved against THIS process's cwd - the operator's - before it becomes
    # FIGTEXT_OUT. `_deps.py:45-46` resolves a relative value against the CHILD's cwd,
    # and the children are started with cwd=HERE, so a relative --out would otherwise
    # land inside this experiment directory.
    out_dir = Path(args.out).expanduser().resolve()
    # parents=True: extract.py and strip-text.py each do `OUT.mkdir(exist_ok=True)` -
    # one level, no parents - so a driver writing <root>/<chapter>/<figure> needs this
    # tool to have made the tree already.
    out_dir.mkdir(parents=True, exist_ok=True)

    try:
        payload = prepare(Path(args.artwork).expanduser().resolve(), out_dir,
                          args.basename,
                          None if args.config is None else Path(args.config).expanduser().resolve())
    except PrepareError as exc:
        (out_dir / 'prepare.json').write_text(
            json.dumps({'error': str(exc), 'warnings': []}, indent=1,
                       ensure_ascii=False))
        print(f'FAILED {args.basename}: {exc}', file=sys.stderr)
        return 1
    except Exception as exc:                      # noqa: BLE001 - an unattended driver
        # reads prepare.json, not a traceback. The type is kept so the cause survives.
        (out_dir / 'prepare.json').write_text(
            json.dumps({'error': f'{type(exc).__name__}: {exc}', 'warnings': []},
                       indent=1, ensure_ascii=False))
        print(f'FAILED {args.basename}: {type(exc).__name__}: {exc}', file=sys.stderr)
        return 1

    (out_dir / 'prepare.json').write_text(
        json.dumps(payload, indent=1, ensure_ascii=False))
    print(f"{payload['basename']}: {payload['blocks']} blocks, "
          f"{payload['sendable']} sendable "
          f"(held: {payload['verbatimBlocks']} verbatim, "
          f"{payload['undecodedBlocks']} undecoded, "
          f"{payload['missingFontBlocks']} missing-font) | "
          f"{payload['chars']} chars, {payload['imageXObjects']} images, "
          f"{payload['paintOps']} paint ops, "
          f"{payload['formTextXObjects']} form-text XObjects")
    for warning in payload['warnings']:
        print(f'  !! {warning}')
    print(f"  -> {out_dir}")
    return 0


if __name__ == '__main__':
    # `process.exitCode`, not an exit that discards queued stdout. Python's sys.exit
    # flushes, but the same discipline keeps the verdict in one place.
    sys.exit(main(sys.argv[1:]))
