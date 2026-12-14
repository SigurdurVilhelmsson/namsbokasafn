#!/usr/bin/env python3
"""svgout.write_svg: every <text> it emits is RENDERED with text-rendering="geometricPrecision"
(ruling (S), [USER] 2026-09-15; reverses the E spec's R2 exclusion of it).

    FIGTEXT_PYLIBS=./pylibs python3 test_svgout.py

WHY. compose.py places each segment of a split line at an absolute x taken from cairo LINEAR
advances. Chromium's default text rendering rounds glyph advances to device pixels, so a long
plain prefix drawn as its own <text> ends up to a whole word space away from where the composer
put the next segment: "af Br2" is drawn "afBr2" at 150 dpi, and a subscript lands inside the
last base glyph (map8 'BaSO'|'4'). geometricPrecision makes Chromium draw linear advances.

WHAT IS ASSERTED, AND HOW. The assertion is about the property a renderer RESOLVES for each
<text>, not about where the attribute is written: text-rendering is an inherited presentation
attribute, so the nearest ancestor-or-self that sets it (as an attribute or in an inline
`style`) decides, and a `<style>` rule selecting `text` would outrank a presentation attribute.
The resolver is checked against planted trees first (positive and negative controls), so a
resolver that answered "geometricPrecision" for everything - or for nothing - stops the file.

WHERE svgout PUTS IT is deliberately NOT pinned here: one attribute on the wrapping <g> leaves
every <text> element byte-identical, which is what keeps the raw-<text> goldens of
test_compose_runexact.py and test_compose_t23.py valid. ⚠️ Since §C140 ⑥b that is true of the KEPT and
ARC elements those goldens compare byte for byte, and NOT of a translated straight label: section K below
pins a style="font-kerning:none" on every layout <text> ([USER] ruling (a), 2026-09-17), and the goldens'
layout-path checks compare text, not bytes. Section L (G21 review-fix round, F2 n7) adds
font-variant-ligatures:none to a FigSym layout <text> only (a FigIS one keeps exactly the K style); Y3b/Y3c (n51)
pin the FigSym metadata's exact face list, which Y3's substring test could not.
"""
import base64
import importlib.util
import io
import os
import re
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent          # never process.cwd() - repo rule
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE / 'pylibs'))
os.environ.setdefault('FIGTEXT_PYLIBS', str(HERE / 'pylibs'))

import svgout                                   # noqa: E402
import figcolour                                # noqa: E402
import figsym                                   # noqa: E402
import figis                                    # noqa: E402
import fontsubset                               # noqa: E402
from fontTools.ttLib import TTFont              # noqa: E402

SVG_NS = '{http://www.w3.org/2000/svg}'
FAILED = []


def check(name, ok, detail=''):
    print(f"  {'PASS' if ok else 'FAIL'}  {name}" + ('' if ok else f'  -- {detail}'))
    if not ok:
        FAILED.append(name)


def precondition(name, ok, detail=''):
    if not ok:
        print(f'  FAIL  precondition: {name}  -- {detail}')
        print('1 FAILED')
        sys.exit(1)


def local(tag):
    return tag.split('}', 1)[-1]


def style_prop(style, prop):
    """The value of `prop` in an inline style declaration list, or None."""
    for decl in (style or '').split(';'):
        if ':' in decl:
            k, v = decl.split(':', 1)
            if k.strip() == prop:
                return v.strip().replace('!important', '').strip()
    return None


def css_text_rule(svg_text):
    """text-rendering set by a <style> rule whose selector list names `text` (or `*`), or None.
    Such a rule outranks a presentation attribute, so it must be seen."""
    val = None
    for block in re.findall(r'<style[^>]*>(.*?)</style>', svg_text, re.S):
        block = re.sub(r'@font-face\{[^}]*\}', '', block)
        for sel, body in re.findall(r'([^{}]+)\{([^}]*)\}', block):
            names = [s.strip() for s in sel.split(',')]
            if any(n in ('text', '*', 'svg text', 'g text') for n in names):
                v = style_prop(body, 'text-rendering')
                if v is not None:
                    val = v
    return val


def resolved_text_rendering(svg_text):
    """[(text content, resolved text-rendering or 'auto')] for every <text>, in document order."""
    root = ET.fromstring(svg_text.encode("utf-8"))
    parent = {c: p for p in root.iter() for c in p}
    rule = css_text_rule(svg_text)
    out = []
    for el in root.iter():
        if local(el.tag) != 'text':
            continue
        val, node = None, el
        while node is not None and val is None:
            val = style_prop(node.get('style'), 'text-rendering') or node.get('text-rendering')
            node = parent.get(node)
        if rule is not None and style_prop(el.get('style'), 'text-rendering') is None:
            val = rule                     # a stylesheet rule beats an inherited/presentation value
        out.append((''.join(el.itertext()), val or 'auto'))
    return out


# --- resolver controls: it must answer both ways on planted trees --------------------------------
W = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">{}</svg>'
precondition('resolver NEGATIVE control: a bare <text> resolves to auto',
             resolved_text_rendering(W.format('<g><text>a</text></g>')) == [('a', 'auto')])
precondition('resolver POSITIVE control: an attribute on an ancestor <g> is inherited',
             resolved_text_rendering(W.format('<g text-rendering="geometricPrecision"><text>a</text></g>'))
             == [('a', 'geometricPrecision')])
precondition('resolver POSITIVE control: an attribute on the <text> itself',
             resolved_text_rendering(W.format('<g><text text-rendering="geometricPrecision">a</text></g>'))
             == [('a', 'geometricPrecision')])
precondition('resolver: the nearest setting wins over an ancestor',
             resolved_text_rendering(W.format('<g text-rendering="geometricPrecision">'
                                              '<text text-rendering="optimizeSpeed">a</text></g>'))
             == [('a', 'optimizeSpeed')])
precondition('resolver: a <style> rule on text outranks an inherited presentation attribute',
             resolved_text_rendering(W.format('<style>text{text-rendering:optimizeSpeed}</style>'
                                              '<g text-rendering="geometricPrecision"><text>a</text></g>'))
             == [('a', 'optimizeSpeed')])

# --- the writer --------------------------------------------------------------------------------
PAGE_H = 100.0
ART = ('<?xml version="1.0" encoding="UTF-8"?>\n'
       '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" '
       'width="200pt" height="100pt" viewBox="0 0 200 100">\n'
       '<rect x="10" y="10" width="50" height="20" fill="none" stroke="#231f20"/>\n</svg>\n')


def item(text, x, y, size=9.0, bold=False, italic=False, rot=0.0, path='layout', **kw):
    return dict(text=text, x=x, y=y, dx=0.0, size=size, bold=bold, italic=italic, rot=rot,
                rgb=(0.137, 0.122, 0.125), path=path, **kw)


ITEMS = [
    # a split translated line: plain prefix with its trailing space, a formula base, a subscript
    item('með umframmagni af ', 0.0, 50.0, block=2, line=0, seg=0),
    item('Br', 87.530, 50.0, block=2, line=0, seg=1),
    item('2', 96.530, 47.0, size=7.0, block=2, line=0, seg=2),
    item('.', 100.423, 50.0, block=2, line=0, seg=3),
    # kept English drawn run-exact, bold and italic faces, and a rotated glyph
    item('Heat', 20.0, 80.0, bold=True, path='run-exact', block=5),
    item('x', 60.0, 80.0, italic=True, path='run-exact', block=6),
    item('B', 120.0, 30.0, rot=4.2674, path='run-exact', block=7),
    item('a < b & c', 20.0, 20.0, block=8, line=0, seg=0),
]

with tempfile.TemporaryDirectory() as td:
    art = Path(td) / 'artwork.svg'
    art.write_text(ART, encoding='utf-8')
    out = Path(td) / 'translated.svg'
    svgout.write_svg(art, out, ITEMS, PAGE_H)
    svg_text = out.read_text(encoding='utf-8')

try:
    res = resolved_text_rendering(svg_text)
except (ET.ParseError, ValueError) as e:
    precondition('the emitted SVG parses as XML', False, str(e))

precondition('CONTROL every item became exactly one <text>, in order (a writer that emitted no '
             '<text> would pass "every <text> is geometricPrecision" vacuously)',
             [t for t, _ in res] == [it['text'] for it in ITEMS], repr([t for t, _ in res]))

bad = [(t, v) for t, v in res if v != 'geometricPrecision']
check(f'S1 every one of the {len(res)} <text> elements resolves to text-rendering=geometricPrecision '
      '(layout segments, the subscript, run-exact bold/italic, the rotated glyph)',
      not bad, repr(bad))

# The artwork above the writer's own elements is not re-styled: only <text> is in scope, and the
# artwork's shapes keep the renderer's default (no shape-rendering / text-rendering on <svg>).
root = ET.fromstring(svg_text.encode("utf-8"))
check('S2 the artwork root <svg> carries no text-rendering (the change is scoped to the writer\'s text)',
      root.get('text-rendering') is None and style_prop(root.get('style'), 'text-rendering') is None,
      repr(root.attrib))
rect = next(e for e in root.iter() if local(e.tag) == 'rect')
chain, node = [], rect
parent = {c: p for p in root.iter() for c in p}
while node is not None:
    chain.append(node.get('text-rendering'))
    node = parent.get(node)
check('S3 the artwork <rect> has no text-rendering on itself or any ancestor', not any(chain), repr(chain))

# --- §C140 ⑥a: eligible kept runs are drawn in FigSym -------------------------------------------
# Cases, each asserting by PARSING the output (not by substring where a parse is possible), per
# the design (T2/T3/T5) and the task-3 brief.


def compose_svg(items):
    """write_svg over a fresh copy of ART with `items` -> the SVG text."""
    with tempfile.TemporaryDirectory() as td:
        art = Path(td) / 'artwork.svg'
        art.write_text(ART, encoding='utf-8')
        out = Path(td) / 'translated.svg'
        svgout.write_svg(art, out, items, PAGE_H)
        return out.read_text(encoding='utf-8')


def font_face_rules(svg_text):
    """[(family, weight, style, b64)] of every @font-face rule, in document order."""
    return re.findall(
        r"@font-face\{font-family:'([^']*)';font-weight:(\d+);font-style:(\w+);"
        r"src:url\(data:font/woff2;base64,([^)]+)\)", svg_text)


def cmap_of(b64):
    return TTFont(io.BytesIO(base64.b64decode(b64))).getBestCmap()


def group_children(svg_text):
    """The local tag names of the <g>'s direct children, in document order."""
    root_ = ET.fromstring(svg_text.encode('utf-8'))
    g = next(e for e in root_.iter() if local(e.tag) == 'g')
    return [local(c.tag) for c in g]


def parses(svg_text, label):
    """True iff `svg_text` parses as XML; otherwise a precondition failure (exits)."""
    try:
        ET.fromstring(svg_text.encode('utf-8'))
        return True
    except ET.ParseError as e:
        precondition(label, False, str(e))
        return False


# Case 1: no FigSym item -> the group is unchanged in shape and every rule/text stays FigIS.
ITEMS_1 = [item('AB', 10.0, 10.0), item('CD', 20.0, 20.0, bold=True)]
svg1 = compose_svg(ITEMS_1)
parses(svg1, 'T1 the no-FigSym-item SVG parses as XML')
faces1 = font_face_rules(svg1)
check("T1a @font-face families are only FigIS, in today's (bold, italic) order",
      [(f[0], f[1], f[2]) for f in faces1] == [('FigIS', '400', 'normal'), ('FigIS', '700', 'normal')],
      repr([f[:3] for f in faces1]))
root1 = ET.fromstring(svg1.encode('utf-8'))
texts1 = [e for e in root1.iter() if local(e.tag) == 'text']
check('T1b every <text> has font-family="FigIS"',
      bool(texts1) and all(e.get('font-family') == 'FigIS' for e in texts1),
      repr([e.get('font-family') for e in texts1]))
# §C140 ㉗ changed T1c/T1d: a figure with FigIS text now carries the Liberation licence (the FigIS
# <metadata>) as the group's first child; before ㉗ it carried none and the first child was a <text>.
metas1 = [e for e in root1.iter() if local(e.tag) == 'metadata']
check('T1c exactly one <metadata> in a figure with no eligible run, and it is the FigIS licence',
      len(metas1) == 1 and (metas1[0].text or '').startswith('Font: FigIS is a subset of Liberation Sans'),
      repr([(m.text or '')[:60] for m in metas1]))
check("T1d the <g>'s first child is that <metadata>, then the <text> elements",
      group_children(svg1) == ['metadata', 'text', 'text'], repr(group_children(svg1)))

# Case 2: one FigSym item ('+') and one FigIS item ('X').
ITEMS_2 = [item('X', 10.0, 10.0), item('+', 30.0, 10.0, family=figsym.FAMILY)]
svg2 = compose_svg(ITEMS_2)
parses(svg2, 'T2 the one-FigSym-item SVG parses as XML')
faces2 = font_face_rules(svg2)
check('T2a @font-face families in order FigIS…, then FigSym 400/normal',
      [f[0] for f in faces2] == ['FigIS', 'FigSym'] and faces2[-1][1:3] == ('400', 'normal'),
      repr([f[:3] for f in faces2]))
root2 = ET.fromstring(svg2.encode('utf-8'))
by_text2 = {''.join(e.itertext()): e.get('font-family')
            for e in root2.iter() if local(e.tag) == 'text'}
check("T2b the FigSym item's <text> is font-family=\"FigSym\", the other is \"FigIS\"",
      by_text2.get('+') == 'FigSym' and by_text2.get('X') == 'FigIS', repr(by_text2))
metas2 = [e for e in root2.iter() if local(e.tag) == 'metadata']
# §C140 ㉗: one <metadata> per embedded family, in the @font-face order (FigIS, then FigSym), as the
# group's first children. Each owner (figis.py, figsym.py) writes its own.
check("T2c two <metadata>, FigIS's then FigSym's, and they are the first two children of the <g>",
      [(m.text or '')[:30] for m in metas2] == ['Font: FigIS is a subset of Lib', 'Font: FigSym is a subset of ST']
      and group_children(svg2)[:2] == ['metadata', 'metadata'], repr(group_children(svg2)))
figis_b64_2 = next((f[3] for f in faces2 if f[0] == 'FigIS'), None)
check("T2d the FigIS face's characters do not include '+' (decoded from its own woff2)",
      figis_b64_2 is not None and ord('+') not in cmap_of(figis_b64_2),
      repr(sorted(cmap_of(figis_b64_2))[:10]) if figis_b64_2 else 'no FigIS face')

# Case 3: every character moved to FigSym -> no FigIS face is emitted at all.
ITEMS_3 = [item('+', 10.0, 10.0, family=figsym.FAMILY), item('=', 30.0, 10.0, family=figsym.FAMILY)]
svg3 = compose_svg(ITEMS_3)
parses(svg3, 'T3 the all-FigSym SVG parses as XML')
faces3 = font_face_rules(svg3)
check('T3 no FigIS face is emitted when no item uses it',
      [f[0] for f in faces3] == ['FigSym'], repr([f[:3] for f in faces3]))
metas3 = [(e.text or '')[:30] for e in ET.fromstring(svg3.encode('utf-8')).iter() if local(e.tag) == 'metadata']
check('T3b ... and so no FigIS licence either: the only <metadata> is FigSym\'s',
      metas3 == ['Font: FigSym is a subset of ST'], repr(metas3))

# --- §C140 ㉗: the FigIS faces are renamed subsets carrying their notices ---------------------------------
# [USER] ruling 4a, docs/decisions/2026-09-26-pre-editor-pivot-translation-rulings.md. These assert on the
# EMBEDDED woff2, decoded from the written SVG: the break they catch is write_svg still reaching an
# unrenamed subsetter, which a figis.py unit test cannot see.
ITEMS_N = [item('Þyngd', 10.0, 10.0), item('Ö', 20.0, 20.0, bold=True), item('á', 30.0, 30.0, italic=True),
           item('ð', 40.0, 40.0, bold=True, italic=True)]
svgN = compose_svg(ITEMS_N)
parses(svgN, 'N0 the four-face SVG parses as XML')
facesN = font_face_rules(svgN)
check('N1 all four FigIS faces are embedded, in (bold, italic) order',
      [(f[0], f[1], f[2]) for f in facesN] == [('FigIS', '400', 'normal'), ('FigIS', '700', 'normal'),
                                              ('FigIS', '400', 'italic'), ('FigIS', '700', 'italic')],
      repr([f[:3] for f in facesN]))
for fam, wt, st, b64 in facesN:
    emb = TTFont(io.BytesIO(base64.b64decode(b64)))
    left = fontsubset.name_violations(emb, figis.FORBIDDEN)
    tm = emb['name'].getDebugName(7) or ''
    check(f'N2 {wt}/{st}: the embedded face names no Reserved Font Name and keeps the trademark notice',
          left == [] and tm.startswith('Liberation is a trademark of Red Hat'), f'{left[:2]} {tm[:40]!r}')
metaN = [e for e in ET.fromstring(svgN.encode('utf-8')).iter() if local(e.tag) == 'metadata']
check('N3 the FigIS <metadata> names exactly the four faces embedded',
      len(metaN) == 1 and '(Regular, Bold, Italic, Bold Italic)' in (metaN[0].text or ''),
      (metaN[0].text or '')[:120] if metaN else 'none')
# A textless figure (§C159) embeds no font, so it owes no licence text.
svgE = compose_svg([])
parses(svgE, 'N4 the textless SVG parses as XML')
check('N4a a textless figure embeds no font and carries no <metadata>',
      font_face_rules(svgE) == [] and 'metadata' not in group_children(svgE),
      repr((font_face_rules(svgE)[:1], group_children(svgE))))

# --- §C140 '6' M6 ([USER] R-12): one FigSym @font-face per STIX face drawn -------------------------------------
# The N1/N2 shapes for FigSym: an item's (bold, italic) selects its face, each face is its own renamed subset of
# the official STIX 1.1.0 face of that name, and the licence is still ONE FigSym <metadata> naming every face.
ITEMS_Y = [item('+', 10.0, 10.0, family=figsym.FAMILY), item('U', 20.0, 20.0, bold=True, family=figsym.FAMILY),
           item('q', 30.0, 30.0, italic=True, family=figsym.FAMILY),
           item('w', 40.0, 40.0, bold=True, italic=True, family=figsym.FAMILY)]
svgY = compose_svg(ITEMS_Y)
parses(svgY, 'Y0 the four-FigSym-face SVG parses as XML')
facesY = font_face_rules(svgY)
check('Y1 one FigSym face per (bold, italic) drawn, in the FigIS order: 400/normal, 700/normal, 400/italic, 700/italic',
      [(f[0], f[1], f[2]) for f in facesY] == [('FigSym', '400', 'normal'), ('FigSym', '700', 'normal'),
                                              ('FigSym', '400', 'italic'), ('FigSym', '700', 'italic')],
      repr([f[:3] for f in facesY]))
WANT_Y = {('400', 'normal'): ('+', (False, False)), ('700', 'normal'): ('U', (True, False)),
          ('400', 'italic'): ('q', (False, True)), ('700', 'italic'): ('w', (True, True))}
for fam, wt, st, b64 in facesY:
    if (wt, st) not in WANT_Y:
        continue
    ch, fkey = WANT_Y[(wt, st)]
    emb = TTFont(io.BytesIO(base64.b64decode(b64)))
    off = figsym.load_face(fkey)[0] if hasattr(figsym, 'load_face') else None
    check(f'Y2 FigSym {wt}/{st}: holds exactly its own item\'s character, names no reserved name or word, and keeps '
          'name ID 7 verbatim from the official face of that name',
          off is not None and set(emb.getBestCmap()) - {0x20} <= {ord(ch)} and ord(ch) in emb.getBestCmap()
          and figsym.name_violations(emb) == []
          and emb['name'].getDebugName(7) == off['name'].getDebugName(7)
          and emb['name'].getDebugName(1) == 'FigSym',
          f"{sorted(chr(c) for c in emb.getBestCmap())} {figsym.name_violations(emb)[:2]}")
metasY = [(e.text or '') for e in ET.fromstring(svgY.encode('utf-8')).iter() if local(e.tag) == 'metadata']
check('Y3 exactly ONE <metadata> (FigSym\'s; no FigIS item), naming all four STIX faces it embeds',
      len(metasY) == 1 and metasY[0].startswith('Font: FigSym is a subset of')
      and all(f'STIXGeneral-{s}' in metasY[0][:200] for s in ('Regular', 'Bold', 'Italic', 'BoldItalic')),
      repr([m[:160] for m in metasY]))
rootY = ET.fromstring(svgY.encode('utf-8'))
attrsY = [(''.join(e.itertext()), e.get('font-family'), e.get('font-weight'), e.get('font-style'))
          for e in rootY.iter() if local(e.tag) == 'text']
check('Y4 each <text> asks for its own face: FigSym, its weight, and italic where it is',
      attrsY == [('+', 'FigSym', '400', None), ('U', 'FigSym', '700', None), ('q', 'FigSym', '400', 'italic'),
                 ('w', 'FigSym', '700', 'italic')], repr(attrsY))
# CONTROL: a figure drawing only Regular FigSym emits exactly today's single 400/normal rule (T2a's shape), and its
# metadata names Regular alone - the per-face split adds nothing where no new face is drawn.
svgYc = compose_svg([item('+', 10.0, 10.0, family=figsym.FAMILY)])
facesYc = font_face_rules(svgYc)
metasYc = [(e.text or '') for e in ET.fromstring(svgYc.encode('utf-8')).iter() if local(e.tag) == 'metadata']
check("Y-ctl CONTROL one Regular FigSym item: exactly one FigSym rule, 400/normal, and the metadata names Regular only",
      [(f[0], f[1], f[2]) for f in facesYc] == [('FigSym', '400', 'normal')] and len(metasYc) == 1
      and metasYc[0].startswith('Font: FigSym is a subset of STIXGeneral-Regular from'),
      repr(([f[:3] for f in facesYc], [m[:80] for m in metasYc])))

# Case 4: the figparts.split() contract (last <style>; remainder \n<g …>…</g>\n</svg>\n) still
# holds with a FigSym face and a <metadata> element present. Imported by path - it lives under
# evidence/, not on this file's import path.
FIGPARTS_PATH = HERE / 'evidence' / '2026-09-17-c4-build' / 'instruments' / 'figparts.py'
_spec = importlib.util.spec_from_file_location('c6a_figparts', FIGPARTS_PATH)
figparts = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(figparts)
try:
    figparts.split(svg2.encode('utf-8'))
    split_err = None
except Exception as e:                          # noqa: BLE001 - the check is "did it raise"
    split_err = repr(e)
check('T4 figparts.split() still accepts the composed SVG with a FigSym face + <metadata>',
      split_err is None, split_err or '')

# --- §C140 ⑥b: translated (layout-path) labels are drawn with kerning OFF ----------------------------
# [USER] ruling (a), docs/decisions/2026-09-17-translated-figure-labels-drawn-unkerned.md: every
# path='layout' <text> is drawn with font-kerning:none, so the browser draws the LINEAR width
# compose.lin_advance planned; run-exact and arc items keep the default. Asserted on the RESOLVED value,
# like S1 - and the resolver models what R-d MEASURED (evidence/2026-09-17-c6b-build/reports/rd/): an
# inline `style` and a <style> rule are honoured, a presentation attribute font-kerning="none" is
# silently IGNORED by Chromium. A writer that emitted the attribute form would draw today's figure; K1
# fails it.


def kerning_rules(svg_text):
    """[(selector, value)] of every <style> rule that sets font-kerning, in document order."""
    out = []
    for block in re.findall(r'<style[^>]*>(.*?)</style>', svg_text, re.S):
        block = re.sub(r'@font-face\{[^}]*\}', '', block)
        for sel, body in re.findall(r'([^{}]+)\{([^}]*)\}', block):
            v = style_prop(body, 'font-kerning')
            if v is not None:
                out += [(s.strip(), v) for s in sel.split(',')]
    return out


def rule_matches(sel, el):
    classes = (el.get('class') or '').split()
    tag, _, cls = sel.partition('.')
    return tag in ('', 'text', '*') and (not cls or cls in classes) and (tag or cls)


def resolved_font_kerning(svg_text):
    """[(text content, resolved font-kerning or 'auto')] for every <text>, in document order. font-kerning is
    INHERITED: the element's own inline style wins; else a matching <style> rule; else the nearest ancestor's
    inline style. A presentation ATTRIBUTE is ignored anywhere (measured, R-d)."""
    root_ = ET.fromstring(svg_text.encode('utf-8'))
    parent_ = {c: p for p in root_.iter() for c in p}
    rules = kerning_rules(svg_text)
    out = []
    for el in root_.iter():
        if local(el.tag) != 'text':
            continue
        val = style_prop(el.get('style'), 'font-kerning')
        if val is None:
            hits = [v for s, v in rules if rule_matches(s, el)]
            val = hits[-1] if hits else None
        node = parent_.get(el)
        while val is None and node is not None:
            val = style_prop(node.get('style'), 'font-kerning')
            node = parent_.get(node)
        out.append((''.join(el.itertext()), val or 'auto'))
    return out


precondition('kerning resolver NEGATIVE control: a bare <text> resolves to auto',
             resolved_font_kerning(W.format('<g><text>a</text></g>')) == [('a', 'auto')])
precondition('kerning resolver POSITIVE control: an inline style on the <text>',
             resolved_font_kerning(W.format('<g><text style="font-kerning:none">a</text></g>')) == [('a', 'none')])
precondition('kerning resolver POSITIVE control: an inline style on an ancestor <g> is inherited',
             resolved_font_kerning(W.format('<g style="font-kerning:none"><text>a</text></g>')) == [('a', 'none')])
precondition('kerning resolver POSITIVE control: a <style> class rule',
             resolved_font_kerning(W.format('<style>.nk{font-kerning:none}</style><g><text class="nk">a</text>'
                                            '<text>b</text></g>')) == [('a', 'none'), ('b', 'auto')])
precondition('kerning resolver MEASURED control (R-d): a presentation attribute is ignored',
             resolved_font_kerning(W.format('<g><text font-kerning="none">a</text></g>')) == [('a', 'auto')])
precondition('kerning resolver: the element\'s own inline style wins over an inheriting ancestor',
             resolved_font_kerning(W.format('<g style="font-kerning:none"><text style="font-kerning:normal">a'
                                            '</text></g>')) == [('a', 'normal')])

ITEMS_K = ITEMS + [
    item('Taugafrumur', 30.0, 60.0, rot=12.5, block=9, line=0, seg=0),   # a rotated layout label (transform)
    item('O', 150.0, 40.0, rot=-30.0, path='arc', block=10),             # an arc glyph
    item('AV', 150.0, 70.0, path=None),                                  # an item with no path at all
]
svg_k = compose_svg(ITEMS_K)
parses(svg_k, 'K the ⑥b SVG parses as XML')
res_k = resolved_font_kerning(svg_k)
precondition('CONTROL every ⑥b item became exactly one <text>, in order',
             [t for t, _ in res_k] == [it['text'] for it in ITEMS_K], repr([t for t, _ in res_k]))
want_k = [(it['text'], 'none' if it['path'] == 'layout' else 'auto') for it in ITEMS_K]
check('K1 every layout <text> resolves to font-kerning:none and every run-exact, arc and path-less one to auto',
      res_k == want_k, f'got {res_k!r}')
raw_k = re.findall(r'<text ([^>]*)>', svg_k)
lay = [a for a, it in zip(raw_k, ITEMS_K) if it['path'] == 'layout']
other = [a for a, it in zip(raw_k, ITEMS_K) if it['path'] != 'layout']
check('K2 each layout <text> carries style="font-kerning:none" exactly once, as its LAST attribute '
      '(after transform on the rotated one)',
      len(lay) == 6 and all(a.count('font-kerning') == 1 and a.endswith(' style="font-kerning:none"') for a in lay)
      and any('transform=' in a for a in lay), repr(lay))
check('K3 no run-exact, arc or path-less <text> mentions font-kerning at all (they stay byte-identical)',
      len(other) == 5 and not any('font-kerning' in a for a in other), repr(other))
check('K4 the stylesheet carries no font-kerning rule (the property is on the element, not in <style>)',
      kerning_rules(svg_k) == [], repr(kerning_rules(svg_k)))
check('K5 no element anywhere carries the IGNORED presentation-attribute form font-kerning="…"',
      'font-kerning="' not in svg_k)

# --- G21 review-fix round (F2 n7): a FigSym LAYOUT segment is drawn with ligatures OFF ---------------------------
# compose measures it with figsym.advance - an unligated hmtx sum - but every official STIX face carries GSUB 'liga'
# (fi, fl, ff, ffi, ffl, fj, ij, IJ) and the subset keeps every layout feature, so the browser would draw `fi` as one
# narrower glyph than the pen advance it was placed with. FigIS (Liberation) has no 'liga', so a FigIS layout item
# keeps exactly its ⑥b style; a run-exact FigSym item (Half A) is outside G21 #7 and stays byte-identical.
ITEMS_L = [item('fi', 10.0, 10.0, italic=True, family=figsym.FAMILY, block=1, line=0, seg=0),
           item('fi', 40.0, 10.0, block=2, line=0, seg=0),
           item('fi', 70.0, 10.0, italic=True, family=figsym.FAMILY, path='run-exact', block=3)]
svg_l = compose_svg(ITEMS_L)
parses(svg_l, 'L the ligature SVG parses as XML')
raw_l = re.findall(r'<text ([^>]*)>', svg_l)
check('L1 (n7) a FigSym layout <text> carries font-variant-ligatures:none beside font-kerning:none, in its one '
      'trailing style', len(raw_l) == 3 and raw_l[0].endswith(' style="font-kerning:none;font-variant-ligatures:none"')
      and style_prop(re.search(r' style="([^"]*)"', raw_l[0]).group(1), 'font-variant-ligatures') == 'none',
      repr(raw_l[:1]))
check('L2 CONTROL a FigIS layout <text> keeps exactly style="font-kerning:none"; a run-exact FigSym one has no style',
      len(raw_l) == 3 and raw_l[1].endswith(' style="font-kerning:none"') and ' style=' not in raw_l[2],
      repr(raw_l[1:]))

# --- G21 review-fix round (F2 n51): the FigSym licence metadata names the EXACT face list ---------------------------
# Y3's substring test cannot see a Bold name gone wrong ('STIXGeneral-Bold' is inside 'STIXGeneral-BoldItalic').
check('Y3b (n51) the four-face metadata names exactly Regular, Bold, Italic, BoldItalic, in that order',
      len(metasY) == 1 and metasY[0].startswith('Font: FigSym is a subset of STIXGeneral-Regular, STIXGeneral-Bold, '
                                                'STIXGeneral-Italic, STIXGeneral-BoldItalic from STIX Fonts 1.1.0'),
      repr(metasY[0][:160] if metasY else None))
_meta_b = figsym.metadata_element(((True, False),))
check('Y3c (n51) a Bold-only FigSym figure\'s metadata names STIXGeneral-Bold alone',
      'is a subset of STIXGeneral-Bold from STIX Fonts 1.1.0' in _meta_b, _meta_b[:120])

# --- figure register ㉓: a labelPlacements `halo` is the letters' outline in the artwork's black, painted BEHIND the fill ----
svg_h = compose_svg([item('Ljos', 10.0, 10.0, block=1, line=0, seg=0, halo=1.4),
                     item('Ljos', 10.0, 30.0, block=2, line=0, seg=0)])
parses(svg_h, 'H the halo SVG parses as XML')
raw_h = re.findall(r'<text ([^>]*)>', svg_h)
check('H1 an item with a halo carries a black stroke of that width, round joins, painted before the fill',
      len(raw_h) == 2 and 'stroke="#231f20" stroke-width="1.400" stroke-linejoin="round" paint-order="stroke"' in raw_h[0],
      repr(raw_h[:1]))
check('H2 CONTROL an item without one is the same element with no stroke at all',
      len(raw_h) == 2 and 'stroke' not in raw_h[1]
      and re.sub(r' (?:stroke[a-z-]*|paint-order|y)="[^"]*"', '', raw_h[0]) == re.sub(r' y="[^"]*"', '', raw_h[1]),
      repr(raw_h))
check('H3 HALO is the artwork\'s own black: K = 1 as figcolour converts it',
      svgout.HALO == '#%02x%02x%02x' % tuple(round(v * 255) for v in figcolour.fill_rgb(['cmyk', 0, 0, 0, 1])),
      svgout.HALO)

print('ALL PASS' if not FAILED else f'{len(FAILED)} FAILED: ' + ', '.join(FAILED))
sys.exit(1 if FAILED else 0)
