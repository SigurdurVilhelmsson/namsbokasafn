"""Inline-drawing width census: preview (release candidate) vs live vs OpenStax.

Read-only. Writes only under the scratch directory given as argv[1].
Run with: python3 -I census.py <scratch-dir>
"""
import glob
import io
import json
import os
import re
import subprocess
import sys
from collections import Counter, defaultdict

import html5lib
from PIL import Image

OUT = sys.argv[1]
EFNI = '/home/siggi/dev/repos/namsbokasafn-efni'
PREVIEW_ROOT = '/home/siggi/dev/repos/namsbokasafn-vefur-readerlayout/static/content/efnafraedi-2e'
LIVE_COMMIT = 'fd9240b0'
PREVIEW_COMMIT = '15e2d9865'
LIVE_PUB = 'books/efnafraedi-2e/05-publication/mt-preview'
OS_DIR = '/home/siggi/.cache/namsbokasafn-audit/2026-12-09-publish-prep/os-inline-img'
OS_SCALED30 = '/home/siggi/.cache/namsbokasafn-audit/2026-12-09-publish-prep/os-scaled30/os-scaled30.json'
COLUMN = 784  # reading column at a 1280 px window (given)
RASTER_EXT = ('.jpg', '.jpeg', '.png', '.gif', '.webp', '.tif', '.tiff')
TOL = 2.0


# ---------------------------------------------------------------- git blobs
class Blobs:
    """Read blobs with one long-lived `git cat-file --batch` (read-only)."""

    def __init__(self, repo):
        self.p = subprocess.Popen(['git', '-C', repo, 'cat-file', '--batch'],
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE)

    def get(self, spec):
        self.p.stdin.write((spec + '\n').encode())
        self.p.stdin.flush()
        header = self.p.stdout.readline().decode().rstrip('\n')
        if header.endswith(' missing') or header.endswith(' ambiguous'):
            return None
        _sha, _typ, size = header.split(' ')
        data = self.p.stdout.read(int(size))
        self.p.stdout.read(1)  # trailing LF
        return data


def git_out(*args):
    return subprocess.run(['git', '-C', EFNI] + list(args), check=True,
                          capture_output=True).stdout.decode()


blobs = Blobs(EFNI)

# ---------------------------------------------------------------- intrinsic size
UNIT_PX = {'': 1.0, 'px': 1.0, 'pt': 4.0 / 3.0, 'pc': 16.0, 'in': 96.0,
           'cm': 96.0 / 2.54, 'mm': 96.0 / 25.4}
LEN_RE = re.compile(r'^\s*([0-9]*\.?[0-9]+(?:[eE][-+]?[0-9]+)?)\s*([a-zA-Z%]*)\s*$')


def svg_root_attrs(data):
    """Return the root <svg> start tag's attributes, read with a real XML pull parser."""
    from xml.etree.ElementTree import XMLPullParser
    pp = XMLPullParser(events=('start',))
    # feed in chunks until the first start event
    for i in range(0, len(data), 4096):
        pp.feed(data[i:i + 4096])
        for _ev, el in pp.read_events():
            return el.tag, dict(el.attrib)
    return None, {}


def svg_len_px(v):
    if v is None:
        return None, 'absent'
    m = LEN_RE.match(v)
    if not m:
        return None, 'unparsed:' + v
    num, unit = float(m.group(1)), m.group(2).lower()
    if unit == '%':
        return None, 'percent:' + v
    if unit not in UNIT_PX:
        return None, 'unit:' + unit
    return num * UNIT_PX[unit], unit or 'px(unitless)'


def intrinsic(data, name):
    """Intrinsic (CSS px) width/height a browser gives the file in an <img>."""
    if data is None:
        return {'ok': False, 'why': 'file missing'}
    if name.lower().endswith('.svg'):
        tag, at = svg_root_attrs(data)
        w, wu = svg_len_px(at.get('width'))
        h, hu = svg_len_px(at.get('height'))
        return {'ok': w is not None, 'kind': 'svg', 'w': w, 'h': h,
                'width_attr': at.get('width'), 'height_attr': at.get('height'),
                'unit': wu, 'viewBox': at.get('viewBox')}
    try:
        im = Image.open(io.BytesIO(data))
    except Exception as e:  # noqa: BLE001
        return {'ok': False, 'why': 'unreadable raster: ' + repr(e)[:120]}
    info = {'ok': True, 'kind': 'raster:' + (im.format or '?'), 'w': im.size[0], 'h': im.size[1]}
    dpi = im.info.get('dpi')
    if dpi:
        info['dpi'] = [float(x) for x in dpi]
    try:
        ex = im.getexif()
        if ex:
            # 282 XResolution, 296 ResolutionUnit
            if 282 in ex:
                info['exif_xres'] = float(ex[282])
                info['exif_resunit'] = ex.get(296)
    except Exception as e:  # noqa: BLE001
        info['exif_err'] = repr(e)
    return info


# ---------------------------------------------------------------- HTML census
CTX_CLASSES = ('eoc-exercise', 'problem', 'solution', 'answer-entry', 'exercise',
               'note', 'example')


def inline_imgs(html_text, keep_figure=False):
    doc = html5lib.parse(html_text, treebuilder='lxml', namespaceHTMLElements=False)
    out = []
    for img in doc.iter('img'):
        anc = list(img.iterancestors())
        in_fig = any(a.tag == 'figure' for a in anc)
        own_id = img.get('id')
        near = None
        if own_id:
            near = ('self', own_id)
        else:
            for a in anc:
                if a.get('id'):
                    near = (a.tag + ('.' + '.'.join(a.get('class').split()) if a.get('class') else ''), a.get('id'))
                    break
        par = img.getparent()
        par_desc = par.tag + ('.' + '.'.join(par.get('class').split()) if par.get('class') else '')
        # wrapper = nearest ancestor carrying media-inline / scaled-down*
        wrapper = None
        for a in anc:
            cls = (a.get('class') or '').split()
            if any(c == 'media-inline' or c.startswith('scaled-down') for c in cls):
                wrapper = a.tag + '.' + '.'.join(cls)
                break
        ctx = []
        for a in anc:
            cls = (a.get('class') or '').split()
            for c in cls:
                if c in CTX_CLASSES:
                    ctx.append(c)
            if a.tag in ('li', 'td', 'th', 'aside', 'table', 'p'):
                ctx.append(a.tag)
        # dedupe keep order
        seen = set()
        ctx = [c for c in ctx if not (c in seen or seen.add(c))]
        out.append({
            'in_figure': in_fig,
            'src': img.get('src'),
            'width_attr': img.get('width'),
            'height_attr': img.get('height'),
            'img_class': img.get('class'),
            'element_id': near[1] if near else None,
            'id_holder': near[0] if near else None,
            'parent': par_desc,
            'wrapper': wrapper,
            'context': ctx,
        })
    # ordinal of each img among ALL imgs on the page sharing its element id (document order)
    per_id = defaultdict(list)
    for r in out:
        per_id[r['element_id']].append(r)
    for _eid, lst in per_id.items():
        for i, r in enumerate(lst):
            r['id_ordinal'] = i
            r['id_count'] = len(lst)
    if not keep_figure:
        out = [r for r in out if not r['in_figure']]
    return out


def chapter_of(page):
    return page.split('/')[0]


# ---------------------------------------------------------------- mapping + originals
mapping = json.loads(blobs.get(f'{PREVIEW_COMMIT}:books/efnafraedi-2e/media/image-mapping.json'))
out2orig = defaultdict(list)
for r in mapping:
    out2orig[r['outputName']].append(r['originalImage'])
orig_multi = {k: v for k, v in out2orig.items() if len(v) > 1}

# originals: files in 01-source/media and media/ (top level only; _orphans etc. excluded)
orig_files = defaultdict(list)
for d in ('books/efnafraedi-2e/01-source/media', 'books/efnafraedi-2e/media'):
    for f in sorted(os.listdir(os.path.join(EFNI, d))):
        full = os.path.join(EFNI, d, f)
        if not os.path.isfile(full):
            continue
        stem, ext = os.path.splitext(f)
        orig_files[stem].append(os.path.join(d, f))


def original_info(output_name):
    stems = out2orig.get(output_name)
    if not stems:
        return None
    stem = stems[0]
    cands = [p for p in orig_files.get(stem, []) if p.lower().endswith(RASTER_EXT)]
    svgs = [p for p in orig_files.get(stem, []) if p.lower().endswith('.svg')]
    res = {'original_stem': stem, 'original_candidates': cands, 'original_svg_candidates': svgs}
    if len(stems) > 1:
        res['mapping_multi'] = stems
    if not cands:
        res['ok'] = False
        res['why'] = 'no raster original found'
        return res
    infos = []
    for p in cands:
        with open(os.path.join(EFNI, p), 'rb') as fh:
            infos.append((p, intrinsic(fh.read(), p)))
    res['original_file'] = infos[0][0]
    res['original'] = infos[0][1]
    if len(infos) > 1:
        res['original_others'] = [{'file': p, 'w': i.get('w'), 'h': i.get('h')} for p, i in infos[1:]]
    res['ok'] = True
    return res


# ---------------------------------------------------------------- OpenStax measured
def load_os(fn, tag):
    rows = json.load(open(os.path.join(OS_DIR, fn)))
    out = {}
    for r in rows:
        os_ = r.get('os')
        usable = isinstance(os_, dict) and (os_.get('w') or 0) > 0
        out.setdefault(r['anchor'], []).append({'src': tag, 'usable': usable, 'row': r})
    return rows, out


os_eager_rows, os_eager = load_os('os-inline-img-eager.json', 'eager')
os_lazy_rows, os_lazy = load_os('os-inline-img.json', 'lazy')
s30 = json.load(open(OS_SCALED30))
os_s30 = {}
for r in s30['rows']:
    os_s30.setdefault(r['anchor'], []).append(r)


def os_measured(anchor, fname):
    for src in (os_eager, os_lazy):
        for e in src.get(anchor, []):
            if e['usable'] and e['row']['file'] == fname:
                return e
    for src in (os_eager, os_lazy):
        for e in src.get(anchor, []):
            if e['row']['file'] == fname:
                return e  # unusable record
    return None


# ---------------------------------------------------------------- preview pages
preview_pages = sorted(glob.glob(PREVIEW_ROOT + '/chapters/*/*.html'))
preview = []
for p in preview_pages:
    rel = os.path.relpath(p, PREVIEW_ROOT + '/chapters')
    for r in inline_imgs(open(p, encoding='utf-8').read()):
        r['page'] = rel
        preview.append(r)

# ---------------------------------------------------------------- live pages
live_paths = [l for l in git_out('ls-tree', '-r', '--name-only', LIVE_COMMIT, LIVE_PUB).splitlines()
              if l.endswith('.html') and '/chapters/' in l]
live_by_id = defaultdict(list)
live_all = []
for lp in live_paths:
    html = blobs.get(f'{LIVE_COMMIT}:{lp}').decode('utf-8')
    rel = lp.split('/chapters/', 1)[1]
    for r in inline_imgs(html, keep_figure=True):
        r['page'] = rel
        live_all.append(r)
        if r['element_id']:
            live_by_id[r['element_id']].append(r)


def src_to_git(src, base_page):
    if src is None:
        return None
    if src.startswith('/content/efnafraedi-2e/'):
        return LIVE_PUB + '/' + src[len('/content/efnafraedi-2e/'):]
    # relative src: resolve against the page's directory
    d = os.path.dirname(LIVE_PUB + '/chapters/' + base_page)
    return os.path.normpath(os.path.join(d, src))


def preview_src_to_file(src):
    if src.startswith('/content/efnafraedi-2e/'):
        return PREVIEW_ROOT + '/' + src[len('/content/efnafraedi-2e/'):]
    raise ValueError(src)


# ---------------------------------------------------------------- build rows
def fnum(x):
    return None if x is None else round(float(x), 2)


def match_live(element_id, page, base, orig_stem):
    """Find the live img for a preview img by element id (img id or nearest ancestor id).

    Ties (several live imgs under one id) are broken by same page, then same file name,
    then the original's stem; returns (pick or None, candidates)."""
    cands = live_by_id.get(element_id, []) if element_id else []
    pick = None
    if len(cands) == 1:
        pick = cands[0]
    elif len(cands) > 1:
        same_page = [c for c in cands if c['page'] == page]
        same_ch = [c for c in cands if chapter_of(c['page']) == chapter_of(page)]
        same_file = [c for c in cands if os.path.basename(c['src'] or '') == base]
        same_orig = [c for c in cands if orig_stem and os.path.splitext(os.path.basename(c['src'] or ''))[0] == orig_stem]
        for pool in (same_page, [c for c in same_ch if c in same_file], same_file,
                     [c for c in same_ch if c in same_orig], same_ch):
            if len(pool) == 1:
                pick = pool[0]
                break
    return pick, cands


translated_names = set(out2orig)
rows = []
untranslated_inline = []
is_named_not_mapped = []
for r in preview:
    base = os.path.basename(r['src'] or '')
    if base not in translated_names:
        if re.search(r'_IS\.[a-z]+$', base):
            is_named_not_mapped.append({'page': r['page'], 'element_id': r['element_id'], 'file': base})
        untranslated_inline.append({'page': r['page'], 'element_id': r['element_id'], 'file': base,
                                    'wrapper': r['wrapper'], 'parent': r['parent']})
        continue
    row = {
        'page': r['page'],
        'element_id': r['element_id'],
        'id_holder': r['id_holder'],
        'file': base,
        'parent': r['parent'],
        'wrapper': r['wrapper'],
        'wrapper_classes': (r['wrapper'] or r['parent']).split('.', 1)[1] if '.' in (r['wrapper'] or r['parent']) else '',
        'context': r['context'],
        'preview_width_attr': r['width_attr'],
        'preview_height_attr': r['height_attr'],
    }
    # preview file intrinsic (the translated SVG itself)
    pf = preview_src_to_file(r['src'])
    with open(pf, 'rb') as fh:
        pi = intrinsic(fh.read(), pf)
    row['preview_file_intrinsic_w'] = fnum(pi.get('w'))
    row['preview_file_root_width'] = pi.get('width_attr')
    cls = row['wrapper_classes'].split('.') if row['wrapper_classes'] else []
    scaled60 = ('scaled-down' in cls) and ('media-inline' in cls)
    scaled30 = any(c == 'scaled-down-30' for c in cls)
    span_scaled = ('scaled-down' in cls) and ('media-inline' not in cls)
    row['class_flags'] = {'media_inline_scaled_down_60pct_rule': scaled60,
                          'scaled_down_30_B7': scaled30,
                          'scaled_down_without_media_inline_no_rule': span_scaled}
    cap = COLUMN * (0.6 if scaled60 else 1.0)
    row['preview_cap_px'] = round(cap, 1)
    try:
        wattr = float(r['width_attr']) if r['width_attr'] else None
    except ValueError:
        wattr = None
    row['preview_display_w'] = None if wattr is None else round(min(wattr, cap), 1)
    row['preview_capped_by_column'] = (wattr is not None and wattr > cap)
    narrow = [c for c in r['context'] if c in ('li', 'td', 'eoc-exercise', 'answer-entry', 'problem', 'solution', 'aside', 'exercise', 'note')]
    row['narrower_box_context'] = narrow
    # live
    pick, cands = match_live(r['element_id'], r['page'], base, out2orig[base][0])
    if len(cands) > 1:
        row['live_candidates'] = [{'page': c['page'], 'file': os.path.basename(c['src'] or '')} for c in cands]
        # positional cross-check: same index among imgs sharing the id, same count, on both sides
        if pick is not None:
            row['live_position_check'] = {
                'preview_ordinal': r['id_ordinal'], 'preview_count': r['id_count'],
                'live_ordinal': pick['id_ordinal'], 'live_count': pick['id_count'],
                'agrees': (r['id_ordinal'] == pick['id_ordinal'] and r['id_count'] == pick['id_count'])}
    if pick is None:
        row['live'] = None
        row['live_note'] = 'no live element with this id' if not cands else 'ambiguous live match'
    else:
        lg = src_to_git(pick['src'], pick['page'])
        data = blobs.get(f'{LIVE_COMMIT}:{lg}') if lg else None
        li = intrinsic(data, lg or '')
        lbase = os.path.basename(pick['src'] or '')
        live = {'page': pick['page'], 'file': lbase, 'git_path': lg,
                'wrapper': pick['wrapper'], 'parent': pick['parent'], 'in_figure': pick['in_figure'],
                'intrinsic_w': fnum(li.get('w')), 'intrinsic_h': fnum(li.get('h')),
                'kind': li.get('kind'), 'root_width': li.get('width_attr'), 'unit': li.get('unit'),
                'width_attr_on_page': pick['width_attr'], 'ok': li.get('ok'), 'why': li.get('why')}
        if 'dpi' in li:
            live['dpi'] = li['dpi']
        live['same_page_name'] = pick['page'] == r['page']
        lstem = os.path.splitext(lbase)[0]
        if lbase == base:
            live['shows'] = 'same translated file name'
        elif lstem == out2orig[base][0]:
            live['shows'] = 'original English raster'
        elif lbase in translated_names:
            live['shows'] = 'a different translated file'
        else:
            live['shows'] = 'other'
        row['live'] = live
        # preview-vs-live file bytes identical?
        if lbase == base:
            with open(pf, 'rb') as fh:
                row['live_file_identical_to_preview'] = (fh.read() == data)
    # openstax model
    oi = original_info(base)
    row['openstax_model'] = None
    if oi and oi.get('ok'):
        row['openstax_model'] = {'original_file': oi['original_file'], 'w': oi['original']['w'],
                                 'h': oi['original']['h'], 'kind': oi['original']['kind']}
        for k in ('dpi', 'exif_xres', 'exif_resunit'):
            if k in oi['original']:
                row['openstax_model'][k] = oi['original'][k]
        if 'original_others' in oi:
            row['openstax_model']['others'] = oi['original_others']
        if oi.get('original_svg_candidates'):
            row['openstax_model']['svg_also'] = oi['original_svg_candidates']
    else:
        row['openstax_model_note'] = oi
    m = os_measured(r['element_id'], base)
    if m:
        o = m['row']['os']
        row['openstax_measured'] = {'source': m['src'], 'usable': m['usable'],
                                    'w': (o.get('w') if isinstance(o, dict) else None),
                                    'raw': o if isinstance(o, dict) else str(o),
                                    'ctx': m['row'].get('ctx'), 'ours_w_then': (m['row'].get('ours') or {}).get('w')}
    s = os_s30.get(r['element_id'])
    if s:
        row['openstax_scaled30_measured'] = [{'viewport': x['viewport'], 'w': x['os']['w'],
                                              'naturalW': x['os']['naturalW'], 'colW': x['os'].get('colW')} for x in s]
    rows.append(row)

# ---------------------------------------------------------------- verdicts
def verdict(row):
    flags = row['class_flags']
    live = row['live']
    model = row['openstax_model']
    if flags['scaled_down_30_B7']:
        return 'B7-excluded', 'scaled-down-30 (open item B7): no verdict'
    if live is None:
        return 'no-live', row.get('live_note')
    if not live.get('ok') or live.get('intrinsic_w') is None:
        return 'no-live-width', f"live file width unreadable: {live.get('why') or live.get('unit')}"
    if model is None:
        return 'no-model', 'no original raster found'
    lw, ow = live['intrinsic_w'], model['w']
    reasons = []
    if live['shows'] == 'original English raster':
        reasons.append('live shows the original English raster')
    elif live['shows'] in ('same translated file name', 'a different translated file'):
        reasons.append(f"live shows a translated {live['kind']} ({live['root_width']!r} -> {lw} px)")
    if flags['media_inline_scaled_down_60pct_rule']:
        reasons.append('carries scaled-down (reader caps it at 60% of its box on live and preview)')
    if flags['scaled_down_without_media_inline_no_rule']:
        reasons.append('carries scaled-down on a span (no reader rule styles it)')
    if abs(lw - ow) <= TOL:
        return 'agree', '; '.join(reasons)
    return 'disagree', '; '.join(reasons + [f'live intrinsic {lw} px vs OpenStax model {ow} px'])


# OpenStax's own box at 1280, as MEASURED (read off the measurements, not predicted):
#   697 = 6.4 PhosphOrb drawn 'full' (lazy row); 719 = answer key 7, seven rows capped there;
#   761 = 1.5 SigDigits1/2 drawn 'full'. Narrower boxes (lists, notes, tables) were not measured.
OS_BOX_MIN, OS_BOX_MAX = 697.0, 761.0


def r1(x):
    return round(x, 1)


for row in rows:
    v, why = verdict(row)
    row['verdict'] = v
    row['verdict_reason'] = why
    flags = row['class_flags']
    live = row['live']
    model = row['openstax_model']
    # live, drawn at a 1280 window: upper bound (its box is the 784 column at most; narrower boxes not measured)
    if live and live.get('intrinsic_w') is not None:
        cap = row['preview_cap_px']  # same reader CSS on live and preview: 784, or 60% of it for .media-inline.scaled-down
        row['live_drawn_1280_upper'] = r1(min(live['intrinsic_w'], cap))
        row['live_capped_by_box'] = live['intrinsic_w'] > cap
        row['live_display_cap_note'] = ('live intrinsic %s px > %s px cap: live fills its box' % (live['intrinsic_w'], cap)
                                        if live['intrinsic_w'] > cap else 'live not capped by the column')
    if model:
        w = float(model['w'])
        # band of the model against OpenStax's measured box widths
        if w <= OS_BOX_MIN:
            band = 'model<=697: narrower than every measured OpenStax box'
        elif w >= OS_BOX_MAX:
            band = 'model>=761: wider than every measured OpenStax box (OpenStax fills its box)'
        else:
            band = 'model 698-760: capped or not depending on the OpenStax box'
        row['openstax_model_band'] = band
        lo, hi = min(w, OS_BOX_MIN), min(w, OS_BOX_MAX)
        if flags['scaled_down_30_B7']:
            row['openstax_model_role'] = 'B7: OpenStax draws 30% of its own width (os-scaled30); not modelled here'
            row['openstax_drawn_1280_est'] = None
        elif flags['media_inline_scaled_down_60pct_rule']:
            row['openstax_model_role'] = ('natural width only: OpenStax draws a scaled-down image at 0.6 x min(natural, box) '
                                          '(see summary validation.scaled_down)')
            row['openstax_drawn_1280_est'] = [r1(0.6 * lo), r1(0.6 * hi)]
        elif flags['scaled_down_without_media_inline_no_rule']:
            row['openstax_model_role'] = ('natural width only: a scaled-down media inside a paragraph; OpenStax width not '
                                          'measured (the lazy run found no img); if its scaled-down rule applies as on the 5 '
                                          'measured, 0.6 x min(natural, box)')
            row['openstax_drawn_1280_est'] = [r1(0.6 * lo), r1(0.6 * hi)]
        else:
            if w <= OS_BOX_MIN:
                row['openstax_model_role'] = 'drawn width (validated: see summary validation.drawn_unclassed_narrower_than_box)'
            else:
                row['openstax_model_role'] = 'natural width; OpenStax draws min(natural, its box) (see summary validation.capped)'
            row['openstax_drawn_1280_est'] = [r1(lo), r1(hi)]
    # display-level split of a verdict (does not change the verdict)
    if v in ('agree', 'disagree') and model:
        w = float(model['w'])
        if v == 'agree':
            row['display_split'] = ('identity: live serves the raster the model measures'
                                    if live['shows'] == 'original English raster'
                                    else 'live SVG declares 1300 px and the original is 1300 px wide')
        elif flags['scaled_down_without_media_inline_no_rule']:
            row['display_split'] = ('span.scaled-down: live fills its box (no reader rule); OpenStax not measured '
                                    '(if its scaled-down rule applies: 0.6 x min(natural, box))')
        elif flags['media_inline_scaled_down_60pct_rule']:
            if w >= OS_BOX_MAX:
                row['display_split'] = 'scaled-down: both draw 60% of their own box (live 1300 px; OpenStax natural >= 761)'
            elif w <= OS_BOX_MIN:
                row['display_split'] = 'scaled-down: live draws 60% of its box; OpenStax 60% of the natural width'
            else:
                row['display_split'] = 'scaled-down, between: depends on the OpenStax box (natural 698-760)'
        elif w >= OS_BOX_MAX:
            row['display_split'] = 'both fill their own box at 1280 (live 1300 px; OpenStax natural >= 761)'
        elif w <= OS_BOX_MIN:
            row['display_split'] = 'live fills its box; OpenStax draws the natural width'
        else:
            row['display_split'] = 'between: OpenStax fills its box or not, depending on the box (natural 698-760)'

# ---------------------------------------------------------------- model validation over measured rows
def model_for_file(fname):
    if fname in translated_names:
        oi = original_info(fname)
        if oi and oi.get('ok'):
            return oi['original']['w'], oi['original_file'], 'translated->original'
        return None, None, 'translated, no original'
    stem = os.path.splitext(fname)[0]
    cands = [p for p in orig_files.get(stem, []) if p.lower().endswith(RASTER_EXT)]
    if cands:
        with open(os.path.join(EFNI, cands[0]), 'rb') as fh:
            return intrinsic(fh.read(), cands[0])['w'], cands[0], 'untranslated->itself'
    return None, None, 'untranslated, not found'


validation = []
seen = set()
for tag, rowsrc in (('eager', os_eager_rows), ('lazy', os_lazy_rows)):
    for r in rowsrc:
        key = (r['anchor'], r['file'])
        o = r.get('os')
        usable = isinstance(o, dict) and (o.get('w') or 0) > 0
        mw, mf, how = model_for_file(r['file'])
        rec = {'set': tag, 'key': r['key'], 'anchor': r['anchor'], 'file': r['file'], 'ctx': r['ctx'],
               'os_w': o.get('w') if isinstance(o, dict) else None, 'os_box': o.get('box') if isinstance(o, dict) else None,
               'os_pos': o.get('pos') if isinstance(o, dict) else None,
               'os_gapL': o.get('gapL') if isinstance(o, dict) else None, 'os_gapR': o.get('gapR') if isinstance(o, dict) else None,
               'usable': usable, 'model_w': mw, 'model_file': mf, 'model_how': how,
               'duplicate_of_eager': (tag == 'lazy' and key in seen)}
        if usable and mw is not None:
            rec['diff'] = round(o['w'] - mw, 2)
            rec['match'] = abs(o['w'] - mw) <= TOL
        if tag == 'eager':
            seen.add(key)
        validation.append(rec)

# scaled-down-30 naturalW validation (natural width measured on OpenStax)
s30_val = []
for r in s30['rows']:
    mw, mf, how = model_for_file(r['file'])
    s30_val.append({'viewport': r['viewport'], 'anchor': r['anchor'], 'file': r['file'],
                    'os_naturalW': r['os']['naturalW'], 'model_w': mw, 'model_file': mf, 'how': how,
                    'match': (mw is not None and abs(r['os']['naturalW'] - mw) <= TOL)})

# ---------------------------------------------------------------- stratified validation + explanation check
# OpenStax box per measured context at 1280, READ OFF the measurements:
#   body column (1.5)   761: SigDigits1/2 drawn 'full' (gapL 0, gapR 0)
#   example (aside)     697: 6.4 PhosphOrb drawn 'full' inside an example
#   answer key (7)      719: seven unclassed rows stop at 719 (os-scaled30 also reports colW 719 for ch2's answer key)
our_ctx = {r['element_id']: r['context'] for r in rows}


def os_box_for(rec):
    ctx = our_ctx.get(rec['anchor'], [])
    if 'aside' in ctx or 'example' in ctx:
        return 697.0, 'example box 697 (6.4 PhosphOrb full)'
    if rec['key'] == 'ak-07':
        return 719.0, 'answer-key box 719 (7 rows stop there)'
    if rec['key'] == 'c01-s1.5':
        return 761.0, 'body column 761 (1.5 SigDigits1/2 full)'
    if rec['key'] == 'c06-s6.4':
        return None, 'no box measured for the 6.4 body'
    return None, 'unknown'


strata = defaultdict(lambda: {'n': 0, 'match': 0, 'rows': []})
explained = []
for rec in validation:
    if not rec['usable'] or rec['duplicate_of_eager'] or rec['model_w'] is None:
        continue
    scaled = 'scaled-down' in (rec['ctx'] or '')
    kind = 'translated' if rec['model_how'] == 'translated->original' else 'untranslated'
    box, box_why = os_box_for(rec)
    if scaled:
        st = 'scaled_down'
    elif box is not None and rec['model_w'] > box + TOL:
        st = 'capped'
    elif box is None and rec['model_w'] > OS_BOX_MIN:
        st = 'capped' if rec['os_w'] < rec['model_w'] - TOL else 'drawn_unclassed_narrower_than_box'
    else:
        st = 'drawn_unclassed_narrower_than_box'
    key = f'{st}:{kind}:{rec["set"]}'
    strata[key]['n'] += 1
    strata[key]['match'] += int(bool(rec.get('match')))
    if not rec.get('match'):
        b = box if box is not None else rec['os_w']
        pred = (0.6 if scaled else 1.0) * min(rec['model_w'], b)
        e = {'anchor': rec['anchor'], 'file': rec['file'], 'set': rec['set'], 'ctx': rec['ctx'], 'stratum': st,
             'measured': rec['os_w'], 'model_natural': rec['model_w'], 'box_used': b,
             'box_source': box_why if box is not None else 'read off this row (drawn full)',
             'predicted': round(pred, 1), 'reproduced_within_2px': abs(pred - rec['os_w']) <= TOL}
        explained.append(e)
        strata[key]['rows'].append(e['anchor'])

val_summary = {
    'natural_width_os_scaled30': {'n': len(s30_val), 'match': sum(1 for x in s30_val if x['match'])},
    'strata': {k: {'n': v['n'], 'match_within_2px': v['match']} for k, v in sorted(strata.items())},
    'mismatches_explained': explained,
    'mismatches_reproduced_by_min_natural_box_x0.6_if_scaled': sum(1 for e in explained if e['reproduced_within_2px']),
    'lazy_file': {
        'rows': len(os_lazy_rows),
        'repeat_eager': sum(1 for v_ in validation if v_['set'] == 'lazy' and v_['duplicate_of_eager']),
        'repeat_eager_with_w0': sum(1 for v_ in validation if v_['set'] == 'lazy' and v_['duplicate_of_eager'] and v_['os_w'] == 0),
        'no_img': sum(1 for r in os_lazy_rows if r.get('os') == 'no img'),
        'new_usable': sum(1 for v_ in validation if v_['set'] == 'lazy' and not v_['duplicate_of_eager'] and v_['usable']),
    },
}

# ---------------------------------------------------------------- controls for the zeros
control = {}
# 1. the no-live path is reachable: a made-up id
pk, cd = match_live('fs-id-made-up-000000', '07/7-answer-key.html', 'X_IS.svg', 'X')
control['made_up_id_match'] = {'pick': pk is not None, 'candidates': len(cd)}
# 2. the matcher over ALL 522 preview inline imgs (translated or not)
miss = []
for r in preview:
    base = os.path.basename(r['src'] or '')
    stem = out2orig[base][0] if base in out2orig else os.path.splitext(base)[0]
    pk, cd = match_live(r['element_id'], r['page'], base, stem)
    if pk is None:
        miss.append({'page': r['page'], 'element_id': r['element_id'], 'file': base, 'candidates': len(cd)})
control['all_preview_inline_unmatched'] = {'n_checked': len(preview), 'unmatched': len(miss), 'rows': miss}
# 3. positional check of the shared-ancestor-id rows
pos = [r['live_position_check'] for r in rows if 'live_position_check' in r]
control['shared_id_rows_position_check'] = {'n': len(pos), 'agree': sum(1 for p_ in pos if p_['agrees']),
                                            'rows': [(r['page'], r['element_id'], r['file'], r['live_position_check'])
                                                     for r in rows if 'live_position_check' in r]}
# 4. live parse did see figure imgs (so "0 live matches inside a figure" is not blindness)
control['live_imgs_parsed'] = {'total': len(live_all), 'in_figure': sum(1 for r in live_all if r['in_figure']),
                               'inline': sum(1 for r in live_all if not r['in_figure'])}
control['translated_rows_whose_live_match_is_in_a_figure'] = sum(1 for r in rows if r['live'] and r['live']['in_figure'])
# 5. the SVG width reader returns non-1300 values (preview files in pt), so 1300 on live is not a reader artefact
control['preview_svg_widths_read'] = Counter(r['preview_file_root_width'] for r in rows).most_common(6)
control['preview_file_width_equals_width_attr'] = sum(
    1 for r in rows if r['preview_file_intrinsic_w'] is not None and r['preview_width_attr']
    and abs(r['preview_file_intrinsic_w'] - float(r['preview_width_attr'])) <= 1)
# 6. the _IS regex fires (so "0 _IS files outside the mapping" is not blindness)
control['translated_rows_matching_IS_regex'] = sum(1 for r in rows if re.search(r'_IS\.[a-z]+$', r['file']))

# ---------------------------------------------------------------- write
def ct(c):
    return [[list(k) if isinstance(k, tuple) else k, v] for k, v in c.most_common()]


summary = {
    'preview_pages': len(preview_pages),
    'live_pages': len(live_paths),
    'preview_inline_imgs': len(preview),
    'preview_inline_translated': len(rows),
    'preview_inline_untranslated': len(untranslated_inline),
    'is_named_not_in_mapping_on_pages': is_named_not_mapped,
    'mapping_rows': len(mapping),
    'mapping_output_names': len(out2orig),
    'mapping_outputs_with_multiple_originals': orig_multi,
    'verdicts': Counter(r['verdict'] for r in rows),
    'live_shows': Counter((r['live'] or {}).get('shows') for r in rows),
    'live_intrinsic_widths': Counter((r['live'] or {}).get('intrinsic_w') for r in rows),
    'display_split': ct(Counter((r['verdict'], r.get('display_split')) for r in rows if r['verdict'] in ('agree', 'disagree'))),
    'disagree_by_class_and_band': ct(Counter(
        (('div.media-inline.scaled-down' if r['class_flags']['media_inline_scaled_down_60pct_rule'] else
          'span.scaled-down' if r['class_flags']['scaled_down_without_media_inline_no_rule'] else
          r['parent']), r['openstax_model_band'])
        for r in rows if r['verdict'] == 'disagree')),
    'agree_with_scaled_down': sum(1 for r in rows if r['verdict'] == 'agree' and (
        r['class_flags']['media_inline_scaled_down_60pct_rule'] or r['class_flags']['scaled_down_without_media_inline_no_rule'])),
    'scaled_down_rows_total': sum(1 for r in rows if r['class_flags']['media_inline_scaled_down_60pct_rule']
                                  or r['class_flags']['scaled_down_without_media_inline_no_rule']),
    'page_renamed_live_vs_preview': sum(1 for r in rows if r['live'] and not r['live']['same_page_name']),
    'validation': {k: v for k, v in val_summary.items() if k != 'mismatches_explained'},
    'controls': {k: (v if k != 'all_preview_inline_unmatched' else {kk: vv for kk, vv in v.items()})
                 for k, v in control.items()},
}
json.dump(rows, open(os.path.join(OUT, 'rows.json'), 'w'), indent=1, ensure_ascii=False, default=list)
json.dump({'validation': validation, 'scaled30_naturalW': s30_val, 'summary': val_summary},
          open(os.path.join(OUT, 'model-validation.json'), 'w'), indent=1, ensure_ascii=False)
json.dump({'untranslated_inline': untranslated_inline}, open(os.path.join(OUT, 'untranslated-inline.json'), 'w'), indent=1, ensure_ascii=False)
json.dump(summary, open(os.path.join(OUT, 'summary.json'), 'w'), indent=1, ensure_ascii=False, default=dict)
print(json.dumps(summary, indent=1, ensure_ascii=False, default=dict))
print('DONE')
