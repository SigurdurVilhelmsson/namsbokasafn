"""masksupersample.py - §C140 B3: redraw the soft-mask images pdftocairo GENERATES for one figure at
`factor` pixels per point, from the figure's own vectors (figure-text.config.json `maskSupersample`,
`_maskSupersample`). Which figures may carry an entry, and by which route, is [USER]'s ruling B3c,
recorded in the campaign register (the 2026-12-10 entry for B1 to B3).

    apply_for_figure(out_dir, basename, config_path) -> dict | None

Called by figure-prepare.py after strip-text.py has written `out_dir/artwork.svg`. Import it after the
pylibs bootstrap (figure-prepare.py and test_masksupersample.py both do it); Pillow is imported only when
an entry applies.

WHY. `pdftocairo -svg` draws a PDF soft mask as an <image> inside a <mask>, rasterised at 1 pixel per
user unit (1 px/pt) over the whole-pixel extents of its clip. An image embedded in the source it copies
unchanged, at any setting. Measured 2026-12-10 on the B3 figures: only the two Electrolys copies carry
generated masks at that density, 511 per copy, nearly all of them the bubbles; the other figures' coarse
rasters are OpenStax's own 72-ppi images, which no conversion setting raises (B3b).

HOW. With an entry {factor: k}, a copy of `out_dir/artwork.pdf` (the text-stripped page strip-text.py
converted) is written with every page box x k and its content wrapped in `q k 0 0 k 0 0 cm ... Q`, in a
temporary directory, never in `out_dir`. It is converted with exactly `svgfix.pdftocairo_svg_argv` and the
same `svgfix.collapse_blend_lerp` pass strip-text.py applies (the donor). Then ONLY the <image> elements
whose pixel size grew are spliced into artwork.svg, each with the transform of the one <use> that draws it
divided by k, so the placed size is unchanged. Everything else in artwork.svg stays byte-identical: the
splice is byte-level (the tree is never re-serialised), and the result is checked against the base in
code (`check_splice`).

The <mask> elements: cairo writes each with no `maskUnits`, so SVG's default `objectBoundingBox` applies
(the figure register's (19), kevpoly: there it drops every straight line in a masked group). Every <mask>
start tag stays byte-identical and the <mask> count is reported before and after. A <mask> ELEMENT as a
whole cannot stay byte-identical: the <use> whose transform is divided is its descendant (cairo writes
<mask><g filter><use transform/></g></mask>), so the use's transform is the one change inside it.

FAIL CLOSED. `MaskSupersampleError(reason, detail)`; figure-prepare.py turns it into a per-figure
PrepareError. The reason strings are a contract (test_masksupersample.py asserts them):
  config-unusable, config-not-object, table-not-object  the config or the table cannot be read
  entry-not-object, unknown-field, bad-factor, bad-reason  this figure's entry has the wrong shape
  svg-unreadable     artwork.svg (or the donor) is missing or does not parse
  donor-failed       the scaled copy could not be written or converted
  collapse-report    the donor's collapse report differs from the base's (out_dir/svgfix.json)
  id-sequence        the donor's image-id sequence is not the base's
  image-shape        an <image> differs in more than width, height and xlink:href, or is malformed
  shrank             an image lost pixels in either direction
  unchanged-differs  an image whose pixel size did not change is not byte-identical in the donor
  use-count          a grown image is drawn by other than exactly one <use> (base or donor)
  use-transform      that <use> carries x/y, a transform other than one matrix(), or a skewed one
  ancestor-transform an element between that <use> and its <mask>/<pattern>/root has a transform
  not-in-mask        a grown image's <use> does not sit inside a <mask>
  box                an edge of the new placed box lies more than 1/k pt outside the old box, or more
                     than 1 - 1/k pt inside it (the old box is snapped outward to whole points, the new
                     one to 1/k pt; both bounds are reached exactly on Electrolys at k = 2, 3 and 4)
  ink                the ink integral moved by more than INK_TOLERANCE_PT x the old box's perimeter
  nothing-grew       no image grew: an entry that grows nothing is an error, not a no-op
  splice-check       the result differs from the base outside the spliced spans (a bug here)

THE INK TOLERANCE, derived from the real data. Ink = alpha summed x pixel area (pt^2): the mask's
coverage, which is what a mask under cairo's `filter-remove-color` applies. Two samplings of the same
vectors differ only at edges, so the difference is scaled by the old placed box's PERIMETER (pt), not its
area. Measured 2026-12-10 on both Electrolys copies at factors 2, 3 and 4 (486, 511 and 511 grown masks
per copy): the largest |delta ink| / perimeter is 0.01416 pt (a 1 x 1 pt mask at factor 3), while the
relative change reaches 40% on 1-2 pixel masks and is 0.15% on the 432 x 281 pt page-sized one. So
INK_TOLERANCE_PT = 0.05 leaves 3.5x the worst measured case; a donor image that is not the base image's
content moves by far more on any mask larger than a few points.

⚠️ MEASURED, AND WORTH KNOWING BEFORE ANYONE PICKS A FACTOR: at factor 2 both Electrolys copies REFUSE
(unchanged-differs). 25 masks per copy keep their pixel size while being redrawn: a 2 x 2 px mask placed
on whole points at 1 px/pt covers a 1 x 1 pt shape, and at 2 px/pt it is again 2 x 2 px. The gate cannot
tell such an image from a source image that changed, so it refuses, as designed. Factors 3 and 4 pass.

⚠️ WHAT THE RING CENSUS CANNOT SEE AFTER A REDRAW: figrings.find_candidates reads only masks whose <use>
carries no transform (the shape the ring defect had at 1 px/pt), and every spliced <use> carries one.
"""
import base64
import io
import json
import math
import os
import re
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

import figconfig
import svgfix

HERE = Path(__file__).resolve().parent          # never process.cwd() - repo rule
CONFIG_PATH = figconfig.CONFIG_PATH
TABLE = 'maskSupersample'

# 🔴 A SECOND IMPLEMENTATION of tools/lib/figure-config-validate.js MS_FACTORS and MS_FIELDS: both tests
# pin this literal (MS-1). Change both or neither. Why 2, 3 and 4 is said there: integers keep the old
# pixel grid inside the new one, 1 is the conversion as it stands, and 4 is the first integer at or above
# the reader's densest display (784 CSS px at device scale 2: about 3.63 px/pt for a 432 pt figure).
FACTORS = (2, 3, 4)
FIELDS = ('factor', 'reason')
MIN_REASON = 40                                 # as the validator's MIN_REASON: over, not at
INK_TOLERANCE_PT = 0.05                         # see the module docstring for the derivation
_EPS = 1e-6                                     # float slack on the box gate's exact 1/k, 1 - 1/k edges

SVG_NS = 'http://www.w3.org/2000/svg'
XLINK_HREF = '{http://www.w3.org/1999/xlink}href'
_IMAGE, _USE, _MASK = (f'{{{SVG_NS}}}{t}' for t in ('image', 'use', 'mask'))
_CONTAINERS = {f'{{{SVG_NS}}}{t}' for t in ('mask', 'pattern', 'svg')}


class MaskSupersampleError(ValueError):
    """A refusal by name: `.reason` is one of the contract strings above, `.detail` says where."""

    def __init__(self, reason, detail=''):
        self.reason = reason
        self.detail = detail
        super().__init__(f'{reason}: {detail}' if detail else reason)


# ── the table ─────────────────────────────────────────────────────────────────────────

def load_table(config):
    """-> the `maskSupersample` table of a parsed config; an absent table is {}."""
    if not isinstance(config, dict):
        raise MaskSupersampleError('config-not-object', type(config).__name__)
    table = config.get(TABLE, {})
    if not isinstance(table, dict):
        raise MaskSupersampleError('table-not-object', f'{TABLE} is {type(table).__name__}')
    return table


def for_figure(table, basename):
    """-> {'factor': int, 'reason': str} for THIS figure's entry, or None. Only this figure's entry is read,
    matched by its exact basename, as artworkedits.for_figure does. JSON cannot tell 4 from 4.0, so an
    integral float is accepted (the validator, reading JSON.parse's numbers, cannot refuse it) and a bool
    is refused (Python's True == 1)."""
    if basename not in table:
        return None
    where = f'{TABLE}.{basename}'
    entry = table[basename]
    if not isinstance(entry, dict):
        raise MaskSupersampleError('entry-not-object', f'{where} is {type(entry).__name__}')
    unknown = sorted(set(entry) - set(FIELDS))
    if unknown:
        raise MaskSupersampleError('unknown-field', f'{where}: {", ".join(unknown)}')
    factor = entry.get('factor')
    if (isinstance(factor, bool) or not isinstance(factor, (int, float))
            or not math.isfinite(factor) or factor != int(factor) or int(factor) not in FACTORS):
        raise MaskSupersampleError(
            'bad-factor', f'{where}.factor is {factor!r}; it must be an integer, one of '
                          f'{", ".join(map(str, FACTORS))}')
    reason = entry.get('reason')
    if not isinstance(reason, str) or len(reason.strip()) <= MIN_REASON:
        raise MaskSupersampleError('bad-reason', f'{where} needs a reason of over {MIN_REASON} characters')
    return {'factor': int(factor), 'reason': reason}


def apply_for_figure(out_dir, basename, config_path=CONFIG_PATH):
    """-> the prepare.json report, or None when the config has no entry for `basename` (nothing is touched).
    The config is read for EVERY figure (figconfig.load), so an unusable one fails every figure."""
    try:
        config = figconfig.load(config_path)
    except figconfig.ConfigError as exc:
        raise MaskSupersampleError('config-unusable', str(exc)) from None
    entry = for_figure(load_table(config), basename)
    if entry is None:
        return None
    return apply_to_dir(Path(out_dir), entry['factor'])


def apply_to_dir(out_dir, factor):
    """Redraw `out_dir/artwork.svg`'s generated masks at `factor` px/pt, in place. -> the report."""
    if factor not in FACTORS:
        raise MaskSupersampleError('bad-factor', f'{factor!r}')
    svg = out_dir / 'artwork.svg'
    if not svg.is_file() or svg.stat().st_size == 0:
        raise MaskSupersampleError('svg-unreadable', f'no usable {svg}')
    base = svg.read_bytes()
    base_report = _read_collapse_report(out_dir / 'svgfix.json')
    with tempfile.TemporaryDirectory(prefix='masksupersample-') as tmp:
        donor, donor_report = build_donor(out_dir / 'artwork.pdf', factor, Path(tmp))
    _same_collapse(base_report, donor_report)
    out, report = splice(base, donor, factor)
    tmp_svg = svg.with_name(svg.name + '.tmp')
    tmp_svg.write_bytes(out)
    os.replace(tmp_svg, svg)
    return report


# ── the donor ─────────────────────────────────────────────────────────────────────────

def _inherited(page_obj, key):
    """A page's own value of `key`, else its nearest /Parent's (MediaBox and CropBox are inheritable)."""
    node, seen = page_obj, 0
    while node is not None and seen < 64:
        if key in node:
            return node[key]
        node = node.get('/Parent')
        seen += 1
    return None


def scale_pdf(src, dst, factor):
    """Write `src` scaled by `factor`: every page box x factor (MediaBox and CropBox resolved through the
    page tree, which may hold them; TrimBox, BleedBox and ArtBox are not inheritable) and every page's
    content wrapped in `q factor 0 0 factor 0 0 cm ... Q`."""
    import pikepdf
    k = int(factor)
    with pikepdf.open(str(src)) as pdf:
        for page in pdf.pages:
            page.contents_coalesce()
            page.contents_add(pdf.make_stream(b'q %d 0 0 %d 0 0 cm\n' % (k, k)), prepend=True)
            page.contents_add(pdf.make_stream(b'\nQ\n'))
            for key in ('/MediaBox', '/CropBox', '/TrimBox', '/BleedBox', '/ArtBox'):
                box = (_inherited(page.obj, key) if key in ('/MediaBox', '/CropBox')
                       else page.obj.get(key))
                if box is not None:
                    page.obj[key] = pikepdf.Array([float(v) * k for v in box])
        pdf.save(str(dst), deterministic_id=True)


def build_donor(pdf_path, factor, workdir):
    """-> (donor svg bytes, its collapse report): the scaled copy converted as strip-text.py converts."""
    pdf_path, workdir = Path(pdf_path), Path(workdir)
    if not pdf_path.is_file():
        raise MaskSupersampleError('donor-failed', f'no {pdf_path}')
    scaled, svg = workdir / 'scaled.pdf', workdir / 'scaled.svg'
    try:
        scale_pdf(pdf_path, scaled, factor)
    except Exception as exc:                      # noqa: BLE001 - reported by name, not swallowed
        raise MaskSupersampleError('donor-failed', f'scaling {pdf_path.name}: {type(exc).__name__}: {exc}') \
            from None
    run = subprocess.run(svgfix.pdftocairo_svg_argv(scaled, svg), capture_output=True, text=True)
    if run.returncode != 0 or not svg.is_file() or svg.stat().st_size == 0:
        raise MaskSupersampleError('donor-failed', f'pdftocairo exit {run.returncode}: '
                                                   f'{run.stderr.strip()[-300:]}')
    data = svg.read_bytes()
    # strip-text.py's collapse_svg, exactly: a pass that cannot run leaves the bytes as cairo wrote them.
    try:
        fixed, report = svgfix.collapse_blend_lerp(data)
    except (ValueError, SyntaxError) as exc:      # ElementTree.ParseError is a SyntaxError
        fixed, report = data, {'error': f'{type(exc).__name__}: {exc}'}
    return fixed, report


def _read_collapse_report(path):
    try:
        return json.loads(Path(path).read_text(encoding='utf-8'))
    except (OSError, ValueError) as exc:
        raise MaskSupersampleError('collapse-report', f'{path} (strip-text.py --svg writes it on every '
                                                      f'run): {type(exc).__name__}: {exc}') from None


def _same_collapse(base_report, donor_report):
    """The donor must have been through the same collapse as the base: both failed, or equal reports."""
    if not isinstance(base_report, dict):
        raise MaskSupersampleError('collapse-report', f'svgfix.json holds {type(base_report).__name__}')
    if ('error' in base_report) != ('error' in donor_report) or (
            'error' not in base_report and base_report != donor_report):
        raise MaskSupersampleError('collapse-report', f'artwork.svg {base_report!r}, the redraw {donor_report!r}')


# ── reading an SVG twice: the tree for meaning, the bytes for the splice ──────────────

def _open_tag(name):
    # QUOTE-AWARE, not `[^>]*` (CLAUDE.md: a bare `>` is legal inside an attribute value). The alternation's
    # branches start with disjoint characters, so the match is linear in the tag's length.
    return re.compile(rb'<' + name + rb'(?=[\s/>])(?:[^>"\']|"[^"]*"|\'[^\']*\')*>')


_IMAGE_TAG, _USE_TAG, _MASK_TAG = (_open_tag(n) for n in (b'image', b'use', b'mask'))
_ATTR = re.compile(rb'\s([A-Za-z_][\w:.-]*)="([^"]*)"')


def _attrs(tag):
    """-> {name: (value, start, end)} of a start tag's double-quoted attributes (spans inside `tag`)."""
    return {m.group(1): (m.group(2), m.start(2), m.end(2)) for m in _ATTR.finditer(tag)}


class _Doc:
    """An SVG parsed (ElementTree) and located (byte spans of every <image>, <use> and <mask> start tag),
    the two cross-checked element by element, so a byte edit always lands on the element the parse meant."""

    def __init__(self, data, label):
        self.data, self.label = data, label
        try:
            self.root = ET.fromstring(data)
        except ET.ParseError as exc:
            raise MaskSupersampleError('svg-unreadable', f'{label}: {exc}') from None
        self.parent = {c: p for p in self.root.iter() for c in p}
        self.images = list(self.root.iter(_IMAGE))
        self.uses = list(self.root.iter(_USE))
        self.masks = list(self.root.iter(_MASK))
        self.image_tags = list(_IMAGE_TAG.finditer(data))
        self.use_tags = list(_USE_TAG.finditer(data))
        self.mask_tags = list(_MASK_TAG.finditer(data))
        for what, els, tags in (('<image>', self.images, self.image_tags), ('<use>', self.uses, self.use_tags),
                                ('<mask>', self.masks, self.mask_tags)):
            if len(els) != len(tags):
                raise MaskSupersampleError('splice-check', f'{label}: {len(els)} {what} parsed, {len(tags)} '
                                                           f'start tags found in the bytes')
            for el, m in zip(els, tags):
                if len(_attrs(m.group(0))) != len(el.attrib):
                    raise MaskSupersampleError('splice-check', f'{label}: a {what} start tag at byte '
                                                               f'{m.start()} has attributes the bytes and '
                                                               f'the parse count differently')
        for el, m in zip(self.images, self.image_tags):
            got = _attrs(m.group(0)).get(b'id', (b'',))[0].decode('utf-8')
            if got != (el.get('id') or ''):
                raise MaskSupersampleError('splice-check', f'{label}: <image> {el.get("id")!r} at byte '
                                                           f'{m.start()} reads {got!r}')
        self.uses_of = {}
        for i, (el, m) in enumerate(zip(self.uses, self.use_tags)):
            ref = el.get(XLINK_HREF) or el.get('href') or ''
            raw = _attrs(m.group(0)).get(b'xlink:href', _attrs(m.group(0)).get(b'href', (b'',)))[0]
            if raw.decode('utf-8') != ref:
                raise MaskSupersampleError('splice-check', f'{label}: <use> {ref!r} at byte {m.start()} '
                                                           f'reads {raw!r}')
            if ref.startswith('#'):
                self.uses_of.setdefault(ref[1:], []).append(i)

    def container(self, el):
        """-> (the nearest <mask>/<pattern>/<svg> above `el`, the elements strictly between)."""
        between, node = [], self.parent.get(el)
        while node is not None and node.tag not in _CONTAINERS:
            between.append(node)
            node = self.parent.get(node)
        return node, between


def _matrix(value, where):
    """-> (a, b, c, d, e, f) of an absent transform (identity) or exactly one `matrix(...)`."""
    if value is None:
        return (1.0, 0.0, 0.0, 1.0, 0.0, 0.0)
    m = re.fullmatch(r'\s*matrix\(([^()]*)\)\s*', value)
    nums = re.split(r'[\s,]+', m.group(1).strip()) if m else []
    try:
        vals = tuple(float(v) for v in nums)
    except ValueError:
        vals = ()
    if len(vals) != 6 or not all(math.isfinite(v) for v in vals):
        raise MaskSupersampleError('use-transform', f'{where}: transform {value!r} is not one matrix()')
    return vals


def _fmt(v):
    s = ('%.9f' % v).rstrip('0').rstrip('.')
    return '0' if s in ('', '-0') else s


def _matrix_text(t):
    return 'matrix(' + ', '.join(_fmt(v) for v in t) + ')'


def _box(t, x, y, w, h):
    """The placed box [x0, y0, x1, y1] of a w x h image at (x, y) under an axis-aligned matrix t."""
    xs = (t[0] * x + t[4], t[0] * (x + w) + t[4])
    ys = (t[3] * y + t[5], t[3] * (y + h) + t[5])
    return (min(xs), min(ys), max(xs), max(ys))


def _alpha_sum(href, w, h, where):
    """Sum of the image's alpha over its pixels, in units of full coverage (0..w*h)."""
    from PIL import Image
    text = href.decode('ascii', 'replace')
    if not text.startswith('data:image/') or ';base64,' not in text:
        raise MaskSupersampleError('image-shape', f'{where}: not a base64 data URI')
    try:
        im = Image.open(io.BytesIO(base64.b64decode(re.sub(r'\s+', '', text.split(';base64,', 1)[1]))))
        im.load()
    except Exception as exc:                      # noqa: BLE001 - reported by name
        raise MaskSupersampleError('image-shape', f'{where}: {type(exc).__name__}: {exc}') from None
    if im.size != (w, h):
        raise MaskSupersampleError('image-shape', f'{where}: decodes to {im.size}, attributes say {(w, h)}')
    hist = im.convert('RGBA').getchannel('A').histogram()
    return sum(i * n for i, n in enumerate(hist)) / 255.0


def _int_attr(attrs, name, where):
    raw = attrs.get(name, (b'',))[0]
    if not re.fullmatch(rb'[0-9]+', raw):
        raise MaskSupersampleError('image-shape', f'{where}: {name.decode()}={raw!r} is not a whole number')
    return int(raw)


# ── the splice ────────────────────────────────────────────────────────────────────────

def splice(base, donor, factor):
    """-> (artwork.svg bytes with the donor's grown <image> elements spliced in, the report).
    `base` is artwork.svg as strip-text.py left it; `donor` the scaled page converted the same way."""
    k = int(factor)
    if k < 2 or k != factor:
        raise MaskSupersampleError('bad-factor', f'{factor!r}')
    b, d = _Doc(base, 'artwork.svg'), _Doc(donor, 'the redraw')
    bids, dids = [e.get('id') for e in b.images], [e.get('id') for e in d.images]
    if bids != dids or len(set(bids)) != len(bids):
        first = next((i for i, (x, y) in enumerate(zip(bids, dids)) if x != y), min(len(bids), len(dids)))
        raise MaskSupersampleError('id-sequence', f'{len(bids)} images in artwork.svg, {len(dids)} in the '
                                                  f'redraw; they part at #{first}'
                                   if bids != dids else 'artwork.svg repeats an image id')
    edits, grown, unchanged = [], [], 0
    for i, iid in enumerate(bids):
        bt, dt = b.image_tags[i], d.image_tags[i]
        ba, da = _attrs(bt.group(0)), _attrs(dt.group(0))
        where = f'<image id="{iid}">'
        if not bt.group(0).endswith(b'/>') or not dt.group(0).endswith(b'/>'):
            raise MaskSupersampleError('image-shape', f'{where} is not one self-closing element')
        if set(ba) != set(da) or any(ba[n][0] != da[n][0] for n in ba
                                     if n not in (b'width', b'height', b'xlink:href')):
            raise MaskSupersampleError('image-shape', f'{where}: the redraw changes an attribute other '
                                                      f'than width, height and xlink:href')
        bw, bh = _int_attr(ba, b'width', where), _int_attr(ba, b'height', where)
        dw, dh = _int_attr(da, b'width', where), _int_attr(da, b'height', where)
        if (dw, dh) == (bw, bh):
            if bt.group(0) != dt.group(0):
                raise MaskSupersampleError('unchanged-differs', f'{where} keeps {bw} x {bh} px but its bytes '
                                                                f'change in the redraw')
            unchanged += 1
            continue
        if dw < bw or dh < bh:
            raise MaskSupersampleError('shrank', f'{where}: {bw} x {bh} px -> {dw} x {dh} px')
        grown.append(iid)
        edits.append(_grown_edits(b, d, i, iid, k, (ba, bw, bh), (da, dw, dh)))
    if not grown:
        raise MaskSupersampleError('nothing-grew', f'no image grew at factor {k}: the figure has no soft mask '
                                                   f'pdftocairo generates')
    spans = sorted((s for e in edits for s in e), key=lambda s: s[0])
    for (s0, e0, _), (s1, _, _) in zip(spans, spans[1:]):
        if s1 < e0:
            raise MaskSupersampleError('splice-check', f'two edits overlap at byte {s1}')
    parts, pos = [], 0
    for s, e, rep in spans:
        parts += [base[pos:s], rep]
        pos = e
    parts.append(base[pos:])
    out = b''.join(parts)
    check_splice(base, out, spans, {iid: d.image_tags[dids.index(iid)].group(0) for iid in grown})
    return out, {'factor': k, 'grown': len(grown), 'unchanged': unchanged,
                 'tolerance': {'boxOutwardPt': round(1 / k, 6), 'boxInwardPt': round(1 - 1 / k, 6),
                               'inkPerPerimeterPt': INK_TOLERANCE_PT},
                 'masks': {'before': len(b.masks), 'after': len(_MASK_TAG.findall(out))}}


def _grown_edits(b, d, i, iid, k, base_img, donor_img):
    """Gate one grown image; -> its byte edits [(start, end, replacement)] in the base."""
    (ba, bw, bh), (da, dw, dh) = base_img, donor_img
    where = f'<image id="{iid}">'
    uses = []
    for doc, side in ((b, 'artwork.svg'), (d, 'the redraw')):
        idx = doc.uses_of.get(iid, [])
        if len(idx) != 1:
            raise MaskSupersampleError('use-count', f'{where} is drawn by {len(idx)} <use> in {side}; '
                                                    f'exactly one is required')
        use = doc.uses[idx[0]]
        if use.get('x') is not None or use.get('y') is not None:
            raise MaskSupersampleError('use-transform', f'{where}: its <use> in {side} carries x/y')
        t = _matrix(use.get('transform'), f'{where} in {side}')
        if t[1] != 0 or t[2] != 0 or t[0] == 0 or t[3] == 0:
            raise MaskSupersampleError('use-transform', f'{where} in {side}: {use.get("transform")!r} is not '
                                                        f'axis-aligned')
        box_el, between = doc.container(use)
        if any(n.get('transform') is not None for n in between):
            raise MaskSupersampleError('ancestor-transform', f'{where} in {side}: an element between its '
                                                             f'<use> and its container has a transform')
        if box_el is None or box_el.tag != _MASK:
            raise MaskSupersampleError('not-in-mask', f'{where} in {side} is drawn inside '
                                                      f'{"the root" if box_el is None else box_el.tag}')
        uses.append((idx[0], t))
    (bu, bt), (_, dt) = uses
    new_text = _matrix_text(tuple(v / k for v in dt))
    nt = _matrix(new_text, where)                  # the gates measure what is WRITTEN, not the ideal
    ix, iy = (float(ba.get(n, (b'0',))[0]) for n in (b'x', b'y'))
    old, new = _box(bt, ix, iy, bw, bh), _box(nt, ix, iy, dw, dh)
    # Each edge of the new box moves at most 1/k pt OUTWARD from the old box's edge (measured exactly 1/k)
    # and at most 1 - 1/k pt INWARD (the old box was snapped outward to whole points, the new one to 1/k pt;
    # measured exactly 1 - 1/k). Both bounds are reached on Electrolys at k = 2, 3 and 4.
    outward = max(old[0] - new[0], old[1] - new[1], new[2] - old[2], new[3] - old[3])
    inward = max(new[0] - old[0], new[1] - old[1], old[2] - new[2], old[3] - new[3])
    if outward > 1.0 / k + _EPS or inward > 1.0 - 1.0 / k + _EPS:
        raise MaskSupersampleError('box', f'{where}: placed box {tuple(round(v, 4) for v in new)} against '
                                          f'{tuple(round(v, 4) for v in old)}: an edge moves '
                                          f'{max(outward, 0.0):.4g} pt out (at most {1 / k:g}) or '
                                          f'{max(inward, 0.0):.4g} pt in (at most {1 - 1 / k:g})')
    ink_b = _alpha_sum(ba[b'xlink:href'][0], bw, bh, where) * abs(bt[0] * bt[3])
    ink_d = _alpha_sum(da[b'xlink:href'][0], dw, dh, where) * abs(nt[0] * nt[3])
    perimeter = 2 * ((old[2] - old[0]) + (old[3] - old[1]))
    if abs(ink_d - ink_b) > INK_TOLERANCE_PT * perimeter + _EPS:
        raise MaskSupersampleError('ink', f'{where}: ink {ink_b:.4f} -> {ink_d:.4f} pt^2, beyond '
                                          f'{INK_TOLERANCE_PT} x {perimeter:g} pt')
    bimg = b.image_tags[i]
    edits = [(bimg.start(), bimg.end(), d.image_tags[i].group(0))]
    tag = b.use_tags[bu]
    have = _attrs(tag.group(0)).get(b'transform')
    if have is not None:
        edits.append((tag.start() + have[1], tag.start() + have[2], new_text.encode('ascii')))
    else:                                          # cairo writes transform LAST: before `/>` (or `>`)
        at = tag.end() - (2 if tag.group(0).endswith(b'/>') else 1)
        edits.append((at, at, b' transform="' + new_text.encode('ascii') + b'"'))
    return edits


def check_splice(base, out, spans, grown_tags):
    """The splice's own proof, in code: outside the spans `out` is `base` byte for byte; every <mask>
    start tag and the <mask> count are unchanged; each grown <image> is the donor's element; each spliced
    <use> differs from the base's only in its transform. Raises splice-check."""
    pos_b = pos_o = 0
    for s, e, rep in spans:
        gap = base[pos_b:s]
        if out[pos_o:pos_o + len(gap)] != gap or out[pos_o + len(gap):pos_o + len(gap) + len(rep)] != rep:
            raise MaskSupersampleError('splice-check', f'the result differs from artwork.svg before byte {s}')
        pos_o += len(gap) + len(rep)
        pos_b = e
    if out[pos_o:] != base[pos_b:]:
        raise MaskSupersampleError('splice-check', 'the result differs from artwork.svg after the last edit')
    b, o = _Doc(base, 'artwork.svg'), _Doc(out, 'the result')
    if [m.group(0) for m in b.mask_tags] != [m.group(0) for m in o.mask_tags]:
        raise MaskSupersampleError('splice-check', 'a <mask> start tag or the <mask> count changed')
    if [e.get('id') for e in b.images] != [e.get('id') for e in o.images] or len(b.uses) != len(o.uses):
        raise MaskSupersampleError('splice-check', 'the <image> ids or the <use> count changed')
    for i, iid in enumerate(e.get('id') for e in o.images):
        want = grown_tags.get(iid, b.image_tags[i].group(0))
        if o.image_tags[i].group(0) != want:
            raise MaskSupersampleError('splice-check', f'<image id="{iid}"> is neither the base nor the donor')
    for bu, ou in zip(b.use_tags, o.use_tags):
        ba, oa = _attrs(bu.group(0)), _attrs(ou.group(0))
        if {n: v[0] for n, v in ba.items() if n != b'transform'} != \
                {n: v[0] for n, v in oa.items() if n != b'transform'}:
            raise MaskSupersampleError('splice-check', f'a <use> at byte {bu.start()} changed beyond its '
                                                       f'transform')
