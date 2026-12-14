#!/usr/bin/env python3
"""`masksupersample.py` - §C140 B3: the soft-mask images pdftocairo GENERATES for one figure, redrawn at
`factor` px/pt from the figure's own vectors (figure-text.config.json `maskSupersample`), applied by
figure-prepare.py after strip-text.py has written artwork.svg.

    FIGTEXT_PYLIBS=./pylibs python3 -B test_masksupersample.py

Plain asserts and a module-level `fails` list, like test_artworkedits.py - there is no pytest in this tree,
and CI does not run this file (README: the Python suites are plain scripts).

THE FIXTURE IS GENERATED HERE, never cut from Electrolys: the source artwork lives outside the repo. MASK
is a page with three soft-masked fills under clips, which pdftocairo turns into three GENERATED mask images
at 1 px/pt (one placed at the page origin, so its <use> carries no transform and the splice must INSERT
one, as Electrolys's page-sized mask needs), plus one embedded source image, which pdftocairo copies
unchanged at any factor. PLAIN is the same page without the masks: an entry there grows nothing.

🔴 EVERY "UNCHANGED" HERE IS MEASURED ON THE RESULT, NOT ON THE MODULE'S BOOKKEEPING: the result is
normalised (each <image> element and each <use> transform blanked) and compared with the base byte for
byte, the images and uses that should not move are compared whole, and the mask density is recomputed by
composing transforms through the element that references each mask. The planted violations each fail
ONE gate, by name, and each is paired with the unplanted control it differs from.

⚠️ This file writes ONLY into temporary directories under $TMPDIR.
"""
import base64
import io
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent          # never process.cwd() - repo rule
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE / 'pylibs'))
os.environ.setdefault('FIGTEXT_PYLIBS', str(HERE / 'pylibs'))

import pikepdf                                  # noqa: E402  - after the pylibs bootstrap
from PIL import Image                           # noqa: E402

MS_PATH = HERE / 'masksupersample.py'
PREPARE = HERE / 'figure-prepare.py'
N = pikepdf.Name
B = 'CNX_Fake_MS'
SVG = '{http://www.w3.org/2000/svg}'
XL = '{http://www.w3.org/1999/xlink}href'
R = 'a reason that says what was ruled and why, long enough (test)'

fails = []


def check(label, ok, detail=''):
    print(f"  {'PASS' if ok else 'FAIL'}  {label}" + (f": {detail}" if detail else ''), flush=True)
    if not ok:
        fails.append(label)


def raises(fn):
    """-> (reason or exception class name, message) or (None, result)."""
    try:
        return None, fn()
    except Exception as exc:                      # noqa: BLE001 - reported, not raised
        return getattr(exc, 'reason', type(exc).__name__), str(exc)


def run_py(script, *args, cwd=None):
    """Spawn a tool with a BARE env (no FIGTEXT_PYLIBS), so its own bootstrap is exercised."""
    env = dict(os.environ)
    env.pop('FIGTEXT_PYLIBS', None)
    env.pop('FIGTEXT_OUT', None)
    return subprocess.run([sys.executable, '-B', str(script), *[str(a) for a in args]],
                          capture_output=True, text=True, env=env, cwd=str(cwd) if cwd else None)


def refused(result, code):
    """Did the TOOL exit `code` - or did the interpreter fail to open it? (test_figure_prepare.py)"""
    return result.returncode == code and "can't open file" not in result.stderr


def write_config(path, obj):
    Path(path).write_text(json.dumps(obj), encoding='utf-8')
    return Path(path)


def prepare_json(d):
    p = Path(d) / 'prepare.json'
    return json.loads(p.read_text()) if p.exists() else {}


# ── the generated artwork ─────────────────────────────────────────────────────────────
# The mask group: black ground, a white disc and a grey disc (luminosity, so the masks hold real shading).
MASK_GROUP = (b'0 g 0 0 200 150 re f\n1 g\n'
              b'50 60 m 50 71.046 41.046 80 30 80 c 18.954 80 10 71.046 10 60 c '
              b'10 48.954 18.954 40 30 40 c 41.046 40 50 48.954 50 60 c h f\n'
              b'0.5 g 120 60 m 120 66 115.5 70 110 70 c 104.5 70 100 66 100 60 c '
              b'100 54 104.5 50 110 50 c 115.5 50 120 54 120 60 c h f\n'
              b'0.8 g 0 150 m 40 150 l 0 110 l h f\n')
GROUND = b'0 0 1 rg 0 0 200 150 re f\n'
SOURCE_IMAGE = b'q 24 0 0 18 150 20 cm /Im1 Do Q\n'      # 8 x 6 px drawn over 24 x 18 pt
MASKED = (b'q 8.3 38.6 44.2 43.1 re W n /GS1 gs 1 0 0 rg 0 0 200 150 re f Q\n'   # a red fill, masked
          b'q 98.7 48.2 23.5 23.9 re W n /GS1 gs 0 1 0 rg 0 0 200 150 re f Q\n'  # a green fill, masked
          b'q 0 120 30 30 re W n /GS1 gs 1 1 0 rg 0 0 200 150 re f Q\n')         # at the page's top left
PLAIN_ART = b'1 0 0 rg 20 20 50 50 re f\n'


def synth(dst, content, masks=True):
    pdf = pikepdf.new()
    page = pdf.add_blank_page(page_size=(200, 150))
    res = pikepdf.Dictionary()
    if masks:
        g = pdf.make_stream(MASK_GROUP)
        g.Type, g.Subtype, g.BBox = N('/XObject'), N('/Form'), [0, 0, 200, 150]
        g.Group = pikepdf.Dictionary(S=N('/Transparency'), CS=N('/DeviceGray'))
        smask = pikepdf.Dictionary(Type=N('/Mask'), S=N('/Luminosity'), G=g)
        res.ExtGState = pikepdf.Dictionary(GS1=pikepdf.Dictionary(Type=N('/ExtGState'), SMask=smask))
    im = pdf.make_stream(b''.join(bytes(((x * 30) % 256, (y * 40) % 256, ((x + y) * 15) % 256))
                                  for y in range(6) for x in range(8)))
    im.Type, im.Subtype, im.Width, im.Height = N('/XObject'), N('/Image'), 8, 6
    im.ColorSpace, im.BitsPerComponent = N('/DeviceRGB'), 8
    res.XObject = pikepdf.Dictionary(Im1=im)
    page.Resources = res
    page.Contents = pdf.make_stream(content)
    pdf.save(str(dst), deterministic_id=True)
    return Path(dst)


def tags(data, name):
    return list(re.finditer(rb'<' + name + rb'(?=[\s/>])(?:[^>"\']|"[^"]*"|\'[^\']*\')*>', data))


def attr(tag, name):
    m = re.search(rb'\s' + re.escape(name) + rb'="([^"]*)"', tag)
    return None if m is None else m.group(1)


def image_sizes(data):
    return {attr(m.group(0), b'id').decode(): (int(attr(m.group(0), b'width')), int(attr(m.group(0), b'height')))
            for m in tags(data, b'image')}


def use_of(data, iid):
    """-> the one <use> start tag drawing image `iid` (asserted unique by the callers' preconditions)."""
    hits = [m for m in tags(data, b'use') if attr(m.group(0), b'xlink:href') == b'#' + iid.encode()]
    return hits[0].group(0) if len(hits) == 1 else None


def image_of(data, iid):
    hits = [m for m in tags(data, b'image') if attr(m.group(0), b'id') == iid.encode()]
    return hits[0].group(0) if len(hits) == 1 else None


def normalise(data):
    """Each <image> element blanked and each <use> transform removed: what must be left IDENTICAL."""
    out = re.sub(rb'<image(?=[\s/>])(?:[^>"\']|"[^"]*"|\'[^\']*\')*>', b'<image/>', data)
    return re.sub(rb'(<use(?=[\s/>])(?:[^>"\']|"[^"]*"|\'[^\']*\')*?)\s+transform="[^"]*"', rb'\1', out)


def _tf(s):
    if not s:
        return [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]
    m = re.fullmatch(r'\s*matrix\(([^()]*)\)\s*', s)
    assert m, s
    return [float(v) for v in re.split(r'[\s,]+', m.group(1).strip())]


def _mul(a, b):
    return [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3],
            a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]]


def mask_density(data):
    """THE SECOND INSTRUMENT: {image id: its lowest px per root unit (pt)} for every image drawn inside a
    <mask>, composing the <use>'s transforms up to the mask with every transform above each element that
    references the mask. It reads the result only."""
    root = ET.fromstring(data)
    parent = {c: p for p in root.iter() for c in p}
    byid = {e.get('id'): e for e in root.iter() if e.get('id')}
    refs = {}
    for e in root.iter():
        m = re.match(r'url\(#([^)]+)\)', e.get('mask') or '')
        if m:
            refs.setdefault(m.group(1), []).append(e)
    out = {}
    for u in root.iter(SVG + 'use'):
        img = byid.get((u.get(XL) or '')[1:])
        if img is None or img.tag != SVG + 'image':
            continue
        chain, n = [u], parent.get(u)
        while n is not None and n.tag != SVG + 'mask':
            chain.append(n)
            n = parent.get(n)
        if n is None:
            continue
        local = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]
        for node in reversed(chain):
            local = _mul(local, _tf(node.get('transform')))
        for r in refs.get(n.get('id'), []):
            path, a = [], r
            while a is not None:
                path.append(a)
                a = parent.get(a)
            ctm = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]
            for node in reversed(path):
                ctm = _mul(ctm, _tf(node.get('transform')))
            full = _mul(ctm, local)
            dens = min(1 / math.hypot(full[0], full[1]), 1 / math.hypot(full[2], full[3]))
            out[img.get('id')] = min(out.get(img.get('id'), math.inf), dens)
    return out


def placed_box(data, iid):
    """The placed box of image `iid` under its <use> transform (the image's own x/y included)."""
    it, ut = image_of(data, iid), use_of(data, iid)
    t = _tf((attr(ut, b'transform') or b'').decode())
    x, y = float(attr(it, b'x') or 0), float(attr(it, b'y') or 0)
    w, h = int(attr(it, b'width')), int(attr(it, b'height'))
    xs, ys = (t[0] * x + t[4], t[0] * (x + w) + t[4]), (t[3] * y + t[5], t[3] * (y + h) + t[5])
    return (min(xs), min(ys), max(xs), max(ys))


def png_uri(w, h, rgba):
    buf = io.BytesIO()
    Image.new('RGBA', (w, h), rgba).save(buf, 'PNG')
    return b'data:image/png;base64,' + base64.b64encode(buf.getvalue())


def replace_once(data, old, new):
    """A plant that is REAL: `old` occurs exactly once, and the result differs."""
    assert data.count(old) == 1, (data.count(old), old[:120])
    out = data.replace(old, new, 1)
    assert out != data
    return out


# ── 0. the module and the fixture ─────────────────────────────────────────────────────
check('0 PRECONDITION masksupersample.py exists', MS_PATH.exists(), str(MS_PATH))
MS = None
try:
    import masksupersample as MS                # noqa: E402
except Exception as exc:                          # noqa: BLE001
    check('0b masksupersample.py imports', False, f'{type(exc).__name__}: {exc}')
if MS is not None:
    check('0b masksupersample.py imports', True)

TD = Path(tempfile.mkdtemp(prefix='t-masksupersample-'))
MASK_PDF = synth(TD / 'mask-in.pdf', GROUND + MASKED + SOURCE_IMAGE)
PLAIN_PDF = synth(TD / 'plain-in.pdf', GROUND + PLAIN_ART + SOURCE_IMAGE, masks=False)

# The base: figure-prepare.py with NO --config reads the SHIPPED config, whose table is empty.
r0 = run_py(PREPARE, MASK_PDF, '--basename', B, '--out', TD / 'base')
BASE_DIR = TD / 'base'
check('0c figure-prepare.py, no --config: exit 0 and no maskSupersample key (the shipped table is empty)',
      r0.returncode == 0 and 'maskSupersample' not in prepare_json(BASE_DIR) and 'error' not in prepare_json(BASE_DIR),
      f'{r0.returncode} {r0.stderr[-300:]}')
BASE = (BASE_DIR / 'artwork.svg').read_bytes() if (BASE_DIR / 'artwork.svg').exists() else b''
sizes0 = image_sizes(BASE)
check('0d PRECONDITION the base holds 4 images (3 generated masks + 1 source) and 3 <mask> elements',
      len(sizes0) == 4 and len(tags(BASE, b'mask')) == 3, f'{sizes0!r} masks {len(tags(BASE, b"mask"))}')
SOURCE_ID = next((i for i, s in sizes0.items() if s == (8, 6)), None)
MASK_IDS = [i for i in sizes0 if i != SOURCE_ID]
check('0e PRECONDITION the source image is copied at its own 8 x 6 px; the masks are drawn at 1 px/pt',
      SOURCE_ID is not None and len(MASK_IDS) == 3
      and all(abs(v - 1.0) < 1e-9 for i, v in mask_density(BASE).items() if i in MASK_IDS)
      and set(mask_density(BASE)) == set(MASK_IDS), f'{mask_density(BASE)!r}')
BARE_ID = next((i for i in MASK_IDS if use_of(BASE, i) is not None and attr(use_of(BASE, i), b'transform') is None),
               None)
check('0f PRECONDITION one mask is placed at the page origin: its <use> carries no transform (the insert path)',
      BARE_ID is not None and sum(attr(use_of(BASE, i), b'transform') is None for i in MASK_IDS) == 1,
      f'{[(i, use_of(BASE, i)) for i in MASK_IDS]!r}')
r0p = run_py(PREPARE, PLAIN_PDF, '--basename', B, '--out', TD / 'plain')
PLAIN_SVG = (TD / 'plain' / 'artwork.svg').read_bytes() if (TD / 'plain' / 'artwork.svg').exists() else b''
check('0g PRECONDITION the plain figure prepares (exit 0) with one image, the source one, and no <mask>',
      r0p.returncode == 0 and list(image_sizes(PLAIN_SVG).values()) == [(8, 6)] and not tags(PLAIN_SVG, b'mask'),
      f'{r0p.returncode} {image_sizes(PLAIN_SVG)!r}')

_n = [0]


def copy_base(src=BASE_DIR):
    _n[0] += 1
    dst = TD / f'case-{_n[0]}'
    shutil.copytree(src, dst)
    return dst


# ── 1. no entry: None, and nothing is touched ─────────────────────────────────────────
def inert(label, cfg_obj, raw=None):
    d = copy_base()
    svg = d / 'artwork.svg'
    os.utime(svg, (1_000_000_000, 1_000_000_000))
    before = svg.read_bytes()
    if raw is not None:
        cfg = d / 'cfg.json'
        cfg.write_text(raw, encoding='utf-8')
    else:
        cfg = write_config(d / 'cfg.json', cfg_obj)
    reason, got = raises(lambda: MS.apply_for_figure(d, B, cfg))
    check(f'1 {label}: None, artwork.svg byte-identical and its mtime unchanged',
          reason is None and got is None and svg.read_bytes() == before
          and svg.stat().st_mtime == 1_000_000_000, f'{reason} {got!r}'[:200])


inert('an empty table', {'maskSupersample': {}})
inert('an absent table', {'keptCopies': {}})
inert('an entry for a different basename', {'maskSupersample': {'CNX_Other': {'factor': 4, 'reason': R}}})
inert('a case-variant basename (exact match only)', {'maskSupersample': {B.lower(): {'factor': 4, 'reason': R}}})
inert("a malformed entry for ANOTHER figure (only this figure's entry is read)",
      {'maskSupersample': {'CNX_Other': {'factor': 9}}})
d1 = copy_base()
reason, got = raises(lambda: MS.apply_for_figure(d1, B))
check('1 the shipped config (no config_path): None', reason is None and got is None, f'{reason} {got!r}')

# ── 2. the config and the entry, by name (the Python twin of the validator) ──────────
def entry_refusal(label, cfg_obj, want, raw=None):
    d = copy_base()
    before = (d / 'artwork.svg').read_bytes()
    if raw is not None:
        cfg = d / 'cfg.json'
        cfg.write_text(raw, encoding='utf-8')
    else:
        cfg = write_config(d / 'cfg.json', cfg_obj)
    reason, got = raises(lambda: MS.apply_for_figure(d, B, cfg))
    check(f'2 refuses {label}: {want}, artwork.svg untouched',
          reason == want and (d / 'artwork.svg').read_bytes() == before, f'{reason}: {got!r}'[:200])


entry_refusal('a config repeating a key ANYWHERE, with no entry (G7)', None, 'config-unusable',
              raw='{"maskSupersample": {}, "keptCopies": {"A": "x", "A": "y"}}')
entry_refusal('a config that is not an object', None, 'config-not-object', raw='[]')
entry_refusal('a table that is not an object', {'maskSupersample': []}, 'table-not-object')
entry_refusal('an entry that is a bare reason string', {'maskSupersample': {B: R}}, 'entry-not-object')
entry_refusal('an entry that is an array', {'maskSupersample': {B: [4, R]}}, 'entry-not-object')
entry_refusal('an unknown field', {'maskSupersample': {B: {'factor': 4, 'reason': R, 'note': 'x'}}}, 'unknown-field')
for bad in (None, 1, 5, 2.5, '4', True):
    e = {'reason': R} if bad is None else {'factor': bad, 'reason': R}
    entry_refusal(f'factor {bad!r}', {'maskSupersample': {B: e}}, 'bad-factor')
entry_refusal('no reason', {'maskSupersample': {B: {'factor': 4}}}, 'bad-reason')
entry_refusal('a reason of 40 characters', {'maskSupersample': {B: {'factor': 4, 'reason': 'x' * 40}}}, 'bad-reason')
entry_refusal('a reason that is not a string', {'maskSupersample': {B: {'factor': 4, 'reason': 4}}}, 'bad-reason')
for good, label in ((2, '2'), (3, '3'), (4, '4'), (4.0, '4.0 (JSON cannot tell it from 4)')):
    reason, got = raises(lambda: MS.for_figure({B: {'factor': good, 'reason': R}}, B))
    check(f'2 CONTROL factor {label} is accepted, as the validator accepts it',
          reason is None and got == {'factor': int(good), 'reason': R}, f'{reason} {got!r}')
reason, got = raises(lambda: MS.for_figure({B: {'factor': 4, 'reason': 'x' * 41}}, B))
check('2 CONTROL a reason of exactly 41 characters is accepted (over, not at)', reason is None, f'{reason} {got!r}')

# 🔴 THE SAME LITERAL AS tools/__tests__/figure-config-validate.test.js (MS-1). Change both or neither.
check('MS-1 FACTORS and FIELDS are the literal figure-config-validate.js MS_FACTORS and MS_FIELDS are pinned to',
      MS.FACTORS == (2, 3, 4) and sorted(MS.FIELDS) == ['factor', 'reason'], f'{MS.FACTORS!r} {MS.FIELDS!r}')

# ── 3. an entry: only the payloads and their <use> transforms change ─────────────────
for k in (2, 3, 4):
    d = copy_base()
    cfg = write_config(d / 'cfg.json', {'maskSupersample': {B: {'factor': k, 'reason': R}}})
    reason, rep = raises(lambda: MS.apply_for_figure(d, B, cfg))
    out = (d / 'artwork.svg').read_bytes()
    check(f'3 k={k}: the report says factor {k}, 3 grown, 1 unchanged, 3 masks before and after',
          reason is None and rep == {'factor': k, 'grown': 3, 'unchanged': 1,
                                     'tolerance': {'boxOutwardPt': round(1 / k, 6),
                                                   'boxInwardPt': round(1 - 1 / k, 6),
                                                   'inkPerPerimeterPt': MS.INK_TOLERANCE_PT},
                                     'masks': {'before': 3, 'after': 3}}, f'{reason} {rep!r}'[:300])
    check(f'3a k={k}: everything but the <image> elements and the <use> transforms is byte-identical',
          out != BASE and normalise(out) == normalise(BASE))
    check(f'3b k={k}: the source image and its <use> are byte-identical, and every <mask> start tag is',
          image_of(out, SOURCE_ID) == image_of(BASE, SOURCE_ID) and use_of(out, SOURCE_ID) == use_of(BASE, SOURCE_ID)
          and [m.group(0) for m in tags(out, b'mask')] == [m.group(0) for m in tags(BASE, b'mask')])
    dens = mask_density(out)
    check(f'3c k={k}: every generated mask is drawn at >= k - 0.3 px/pt (the second instrument)',
          set(dens) == set(MASK_IDS) and all(v >= k - 0.3 for v in dens.values()), f'{dens!r}')
    grew = image_sizes(out)
    boxes = {i: (placed_box(BASE, i), placed_box(out, i)) for i in MASK_IDS}
    # The gate's rule, re-measured on the result: each edge moves at most 1/k pt OUTWARD from the old box's
    # edge and at most 1 - 1/k pt INWARD (the old box was snapped outward to whole points, the new one to 1/k).
    outward = max(max(o[0] - n[0], o[1] - n[1], n[2] - o[2], n[3] - o[3]) for o, n in boxes.values())
    inward = max(max(n[0] - o[0], n[1] - o[1], o[2] - n[2], o[3] - n[3]) for o, n in boxes.values())
    check(f'3d k={k}: each mask image grew in both directions; each edge of its placed box moved at most 1/k pt '
          f'out and at most 1 - 1/k pt in',
          all(grew[i][0] > sizes0[i][0] and grew[i][1] > sizes0[i][1] for i in MASK_IDS)
          and outward <= 1 / k + 1e-6 and inward <= 1 - 1 / k + 1e-6,
          f'out {outward:.4f} in {inward:.4f} {grew!r} {boxes!r}'[:300])
    check(f'3e k={k}: the origin mask\'s <use> gained a transform, the others had theirs divided',
          attr(use_of(out, BARE_ID), b'transform') == f'matrix({1 / k:.9f}'.rstrip('0').encode() + b', 0, 0, '
          + f'{1 / k:.9f}'.rstrip('0').encode() + b', 0, 0)'
          and all(attr(use_of(out, i), b'transform') != attr(use_of(BASE, i), b'transform') for i in MASK_IDS),
          f'{use_of(out, BARE_ID)!r}')

# ── 4. each gate refuses its planted violation; each control passes ──────────────────
with tempfile.TemporaryDirectory(dir=str(TD)) as wd:
    DONOR, DONOR_REPORT = MS.build_donor(BASE_DIR / 'artwork.pdf', 4, Path(wd))
G = MASK_IDS[0]
G_USE_D = use_of(DONOR, G)
G_IMG_D = image_of(DONOR, G)
reason, got = raises(lambda: MS.splice(BASE, DONOR, 4))
check('4 CONTROL the unplanted donor splices at k=4 (every plant below differs from it by one change)',
      reason is None and got[1]['grown'] == 3, f'{reason} {got!r}'[:200])
t_d = _tf(attr(G_USE_D, b'transform').decode())
tf_d = attr(G_USE_D, b'transform')


def matrix_bytes(t):
    return ('matrix(' + ', '.join(('%.9f' % v).rstrip('0').rstrip('.') or '0' for v in t) + ')').encode()


def gate(label, want, donor=None, base=None, k=4):
    reason, got = raises(lambda: MS.splice(BASE if base is None else base, DONOR if donor is None else donor, k))
    check(f'4 refuses {label}: {want}', reason == want, f'{reason}: {got!r}'[:220])


gate('a renamed image in the donor', 'id-sequence',
     donor=replace_once(replace_once(DONOR, b'id="' + G.encode() + b'"', b'id="' + G.encode() + b'x"'),
                        b'"#' + G.encode() + b'"', b'"#' + G.encode() + b'x"'))
gate("a grown image whose x changes", 'image-shape',
     donor=replace_once(DONOR, G_IMG_D, G_IMG_D.replace(b' x="0"', b' x="1"', 1)))
gate('a grown image narrower than the base', 'shrank',
     donor=replace_once(DONOR, G_IMG_D, re.sub(rb' width="\d+"', b' width="1"', G_IMG_D, count=1)))
src_d = image_of(DONOR, SOURCE_ID)
gate('a same-size image whose bytes change', 'unchanged-differs',
     donor=replace_once(DONOR, src_d, src_d.replace(b'base64,', b'base64,AAAA', 1)))
check('4 CONTROL the source image is byte-identical in the unplanted donor (what unchanged-differs guards)',
      image_of(DONOR, SOURCE_ID) == image_of(BASE, SOURCE_ID))
gate('a grown image drawn twice in the donor', 'use-count', donor=replace_once(DONOR, G_USE_D, G_USE_D + G_USE_D))
G_USE_B = use_of(BASE, G)
gate('a grown image drawn twice in the base', 'use-count', base=replace_once(BASE, G_USE_B, G_USE_B + G_USE_B))
gate('a skewed <use> transform', 'use-transform',
     donor=replace_once(DONOR, G_USE_D, G_USE_D.replace(tf_d, matrix_bytes([t_d[0], 0.5] + t_d[2:]))))
gate('a <use> transform written as translate()', 'use-transform',
     donor=replace_once(DONOR, G_USE_D, G_USE_D.replace(tf_d, b'translate(%g, %g)' % (t_d[4], t_d[5]))))
gate('a <use> carrying x', 'use-transform',
     donor=replace_once(DONOR, G_USE_D, G_USE_D.replace(b'<use ', b'<use x="1" ', 1)))
m = re.search(rb'(<g filter="[^"]*")(>\s*' + re.escape(G_USE_D) + rb')', DONOR)
gate('a transform on the <g> between the <use> and its <mask>', 'ancestor-transform',
     donor=replace_once(DONOR, m.group(0), m.group(1) + b' transform="matrix(1, 0, 0, 1, 0, 0)"' + m.group(2)))
mm = re.search(rb'<mask id="([^"]+)">((?:(?!</mask>).)*?' + re.escape(G_USE_D) + rb'(?:(?!</mask>).)*?)</mask>',
               DONOR, re.S)
gate('a grown image drawn outside any <mask>', 'not-in-mask',
     donor=replace_once(DONOR, mm.group(0), b'<g id="' + mm.group(1) + b'">' + mm.group(2) + b'</g>'))
gate('a placed box moved 2 pt', 'box',
     donor=replace_once(DONOR, G_USE_D, G_USE_D.replace(tf_d, matrix_bytes(t_d[:4] + [t_d[4] + 8, t_d[5]]))))


def crop_right(img_tag, n):
    """The donor image cut n px narrower on its right (PNG re-encoded, width lowered): one edge of the placed
    box moves n/k pt inward and nothing else changes. -> (new tag, the alpha the cut columns carried)."""
    href = attr(img_tag, b'xlink:href')
    im = Image.open(io.BytesIO(base64.b64decode(href.split(b'base64,', 1)[1]))).convert('RGBA')
    w, h = im.size
    cut = sum(im.crop((w - n, 0, w, h)).getchannel('A').getdata())
    buf = io.BytesIO()
    im.crop((0, 0, w - n, h)).save(buf, 'PNG')
    new = img_tag.replace(href, b'data:image/png;base64,' + base64.b64encode(buf.getvalue()), 1)
    return re.sub(rb' width="\d+"', b' width="%d"' % (w - n), new, count=1), cut


# G's right edge already sits 0.5 pt inside the old box at k=4 (52.5 against 53): one column more is 0.75 pt,
# exactly 1 - 1/k; two columns more is 1 pt, beyond it. The cut columns must carry no ink, or the ink gate
# could be the one that refuses.
G_CUT1, cut1 = crop_right(G_IMG_D, 1)
G_CUT2, cut2 = crop_right(G_IMG_D, 2)
check('4 PRECONDITION the two columns cut below carry no alpha, so only the box gate can see the cut',
      cut1 == 0 and cut2 == 0, f'{cut1} {cut2}')
check('4 PRECONDITION before the cut, G\'s right edge sits 0.5 pt inside the old box',
      abs(placed_box(BASE, G)[2] - 53.0) < 1e-9 and abs(placed_box(MS.splice(BASE, DONOR, 4)[0], G)[2] - 52.5) < 1e-9,
      f'{placed_box(BASE, G)!r}')
reason, got = raises(lambda: MS.splice(BASE, replace_once(DONOR, G_IMG_D, G_CUT1), 4))
check('4 CONTROL a redraw whose right edge moves 0.75 pt inside the old box (exactly 1 - 1/k) passes',
      reason is None, f'{reason}: {got!r}'[:200])
gate('a redraw whose right edge moves 1 pt inside the old box (beyond 1 - 1/k)', 'box',
     donor=replace_once(DONOR, G_IMG_D, G_CUT2))
gw, gh = int(attr(G_IMG_D, b'width')), int(attr(G_IMG_D, b'height'))
gate('a grown image whose redraw is transparent', 'ink',
     donor=replace_once(DONOR, G_IMG_D, G_IMG_D.replace(attr(G_IMG_D, b'xlink:href'), png_uri(gw, gh, (0, 0, 0, 0)))))
gate('a grown image whose redraw is opaque (the gate is two-sided)', 'ink',
     donor=replace_once(DONOR, G_IMG_D, G_IMG_D.replace(attr(G_IMG_D, b'xlink:href'),
                                                        png_uri(gw, gh, (255, 255, 255, 255)))))
gate('a donor that is the base itself (nothing grows)', 'nothing-grew', donor=BASE)
gate('the plain figure (no generated mask; its one image is a source image)', 'nothing-grew',
     base=PLAIN_SVG, donor=MS.build_donor(TD / 'plain' / 'artwork.pdf', 4, TD)[0])

# The self-check: outside the spans the result is the base byte for byte, and no <mask> start tag moves.
reason, _ = raises(lambda: MS.check_splice(BASE, BASE, [], {}))
check('4 CONTROL check_splice passes the base against itself with no edits', reason is None, str(reason))
flip = BASE.index(b'<path')
reason, _ = raises(lambda: MS.check_splice(BASE, BASE[:flip] + b'<PATH' + BASE[flip + 5:], [], {}))
check('4 check_splice refuses one byte changed outside every span: splice-check', reason == 'splice-check', str(reason))
mt = tags(BASE, b'mask')[0]
moved = BASE[:mt.start()] + mt.group(0).replace(b'<mask ', b'<mask maskUnits="userSpaceOnUse" ') + BASE[mt.end():]
reason, _ = raises(lambda: MS.check_splice(
    BASE, moved, [(mt.start(), mt.end(), mt.group(0).replace(b'<mask ', b'<mask maskUnits="userSpaceOnUse" '))], {}))
check('4 check_splice refuses a <mask> start tag changed INSIDE a declared span: splice-check',
      reason == 'splice-check', str(reason))
it0 = tags(BASE, b'image')[0]
fake = it0.group(0).replace(b'base64,', b'base64,AAAA', 1)
reason, _ = raises(lambda: MS.check_splice(BASE, BASE[:it0.start()] + fake + BASE[it0.end():],
                                           [(it0.start(), it0.end(), fake)], {}))
check('4 check_splice refuses an <image> that is neither the base\'s nor the donor\'s: splice-check',
      reason == 'splice-check', str(reason))


# apply_to_dir's own refusals: the collapse report, a missing svg, a missing pdf.
def dir_refusal(label, want, mutate):
    d = copy_base()
    mutate(d)
    reason, got = raises(lambda: MS.apply_to_dir(d, 4))
    check(f'4 apply_to_dir refuses {label}: {want}', reason == want, f'{reason}: {got!r}'[:200])


dir_refusal('a base collapse report that differs from the redraw\'s', 'collapse-report',
            lambda d: (d / 'svgfix.json').write_text(json.dumps(dict(json.loads((d / 'svgfix.json').read_text()),
                                                                      collapsed=1))))
dir_refusal('a missing svgfix.json', 'collapse-report', lambda d: (d / 'svgfix.json').unlink())
dir_refusal('a missing artwork.svg', 'svg-unreadable', lambda d: (d / 'artwork.svg').unlink())
dir_refusal('a missing artwork.pdf', 'donor-failed', lambda d: (d / 'artwork.pdf').unlink())
dir_refusal('an artwork.pdf that is not a PDF', 'donor-failed', lambda d: (d / 'artwork.pdf').write_bytes(b'nope'))
d4 = copy_base()
reason, got = raises(lambda: MS.apply_to_dir(d4, 4))
check('4 CONTROL apply_to_dir passes the untouched copy those differ from', reason is None, f'{reason} {got!r}'[:200])

# ── 5. END TO END through figure-prepare.py ───────────────────────────────────────────
E2E = TD / 'e2e'
E2E.mkdir()
cfg5 = write_config(E2E / 'cfg.json', {'maskSupersample': {B: {'factor': 4, 'reason': R}}})
r1 = run_py(PREPARE, MASK_PDF, '--basename', B, '--out', E2E / 'entry', '--config', cfg5)
pj1 = prepare_json(E2E / 'entry')
check('MS-5 --config with an entry: exit 0, prepare.json carries the report',
      r1.returncode == 0 and pj1.get('maskSupersample') == {
          'factor': 4, 'grown': 3, 'unchanged': 1,
          'tolerance': {'boxOutwardPt': 0.25, 'boxInwardPt': 0.75, 'inkPerPerimeterPt': 0.05},
          'masks': {'before': 3, 'after': 3}}, f'{r1.returncode} {r1.stderr[-300:]} {pj1.get("maskSupersample")!r}')
d5 = copy_base()
MS.apply_to_dir(d5, 4)
check('MS-5a the artwork.svg prepare wrote is the one apply_to_dir writes on the base (same bytes)',
      (E2E / 'entry' / 'artwork.svg').read_bytes() == (d5 / 'artwork.svg').read_bytes())
# strip-text.py saves artwork.pdf without a deterministic /ID, so two runs on one input differ in the
# trailer's second /ID string and nowhere else (measured 2026-12-10): that string is masked, nothing more.
def no_id(data):
    return re.sub(rb'/ID \[<[0-9a-fA-F]*><[0-9a-fA-F]*>\]', b'/ID []', data)


same = [f for f in ('artwork.pdf', 'artwork.png', 'blocks.json', 'runs.json', 'svgfix.json', 'annotations.json')
        if no_id((E2E / 'entry' / f).read_bytes()) == no_id((BASE_DIR / f).read_bytes())]
check('MS-5b every other file prepare writes is byte-identical to the run without an entry (artwork.pdf: but '
      'for its random /ID)', len(same) == 6, f'{same!r}')
strip = lambda p: {k: v for k, v in p.items() if k not in ('artworkSvgPath', 'maskSupersample')}  # noqa: E731
check('MS-5c prepare.json differs from the run without an entry only by the maskSupersample key (and its path)',
      strip(pj1) == strip(prepare_json(BASE_DIR)) and 'maskSupersample' not in prepare_json(BASE_DIR))
r2 = run_py(PREPARE, PLAIN_PDF, '--basename', B, '--out', E2E / 'plain', '--config', cfg5)
pj2 = prepare_json(E2E / 'plain')
check('MS-5d an entry on a figure with no generated mask: exit 1, "maskSupersample refused: nothing-grew"',
      refused(r2, 1) and str(pj2.get('error', '')).startswith('maskSupersample refused: nothing-grew'),
      f'{r2.returncode} {pj2!r}'[:300])
cfg5b = write_config(E2E / 'cfg-bad.json', {'maskSupersample': {B: {'factor': 8, 'reason': R}}})
r3 = run_py(PREPARE, MASK_PDF, '--basename', B, '--out', E2E / 'bad', '--config', cfg5b)
pj3 = prepare_json(E2E / 'bad')
check('MS-5e a factor outside the closed set: exit 1, "maskSupersample refused: bad-factor"',
      refused(r3, 1) and str(pj3.get('error', '')).startswith('maskSupersample refused: bad-factor'),
      f'{r3.returncode} {pj3!r}'[:300])

shutil.rmtree(TD, ignore_errors=True)
print(f"\n{'ALL PASS' if not fails else str(len(fails)) + ' FAILED: ' + ', '.join(fails)}")
sys.exit(1 if fails else 0)
