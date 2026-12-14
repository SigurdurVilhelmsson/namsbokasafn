"""Prototype: scale artwork.pdf by k, convert with svgfix's argv + collapse, compare with the base artwork.svg.
Read-only on the repo; writes only under <out>.
usage: python3 -B proto_donor.py <prepared-dir> <out> <k>"""
import base64, io, json, math, os, re, shutil, subprocess, sys
import xml.etree.ElementTree as ET

EXP = '/home/siggi/dev/repos/namsbokasafn-efni/experiments/figure-text-translation'
sys.path.insert(0, EXP)
sys.path.insert(0, os.path.join(EXP, 'pylibs'))
import pikepdf
import svgfix
from PIL import Image

NS = '{http://www.w3.org/2000/svg}'
XL = '{http://www.w3.org/1999/xlink}href'
prep, out, k = sys.argv[1], sys.argv[2], int(sys.argv[3])
os.makedirs(out, exist_ok=True)
src_pdf = os.path.join(prep, 'artwork.pdf')
donor_pdf = os.path.join(out, 'donor.pdf')
donor_svg = os.path.join(out, 'donor.svg')

with pikepdf.open(src_pdf) as pdf:
    page = pdf.pages[0]
    page.contents_coalesce()
    page.contents_add(pikepdf.Stream(pdf, b'q %d 0 0 %d 0 0 cm\n' % (k, k)), prepend=True)
    page.contents_add(pikepdf.Stream(pdf, b'\nQ\n'))
    for b in ('/MediaBox', '/CropBox', '/TrimBox', '/BleedBox', '/ArtBox'):
        if b in page.obj:
            page.obj[b] = pikepdf.Array([float(x) * k for x in page.obj[b]])
    print('page keys', [str(x) for x in page.obj.keys()])
    pdf.save(donor_pdf)
r = subprocess.run(svgfix.pdftocairo_svg_argv(donor_pdf, donor_svg), capture_output=True, text=True)
print('pdftocairo', r.returncode, r.stderr[-300:])
data = open(donor_svg, 'rb').read()
fixed, rep = svgfix.collapse_blend_lerp(data)
print('collapse', rep)
open(donor_svg, 'wb').write(fixed)

base = open(os.path.join(prep, 'artwork.svg'), 'rb').read()
donor = fixed


def images(raw):
    root = ET.fromstring(raw)
    parent = {c: p for p in root.iter() for c in p}
    ids = {e.get('id'): e for e in root.iter() if e.get('id')}
    imgs = [e for e in root.iter(NS + 'image')]
    uses = {}
    for u in root.iter(NS + 'use'):
        uses.setdefault((u.get(XL) or '')[1:], []).append(u)
    return root, parent, ids, imgs, uses


bR, bP, bI, bImgs, bU = images(base)
dR, dP, dI, dImgs, dU = images(donor)
print('images base', len(bImgs), 'donor', len(dImgs))
print('id seq equal', [e.get('id') for e in bImgs] == [e.get('id') for e in dImgs])
print('masks', len(list(bR.iter(NS + 'mask'))), len(list(dR.iter(NS + 'mask'))))


def alpha_sum(e):
    href = e.get(XL)
    raw = base64.b64decode(href.split('base64,', 1)[1])
    im = Image.open(io.BytesIO(raw))
    im.load()
    mode = im.mode
    a = im.convert('RGBA')
    px = a.getdata()
    return sum(p[3] for p in px) / 255.0, im.size, mode


def tf(s):
    if not s:
        return (1.0, 0.0, 0.0, 1.0, 0.0, 0.0)
    m = re.fullmatch(r'\s*matrix\(([^)]*)\)\s*', s)
    v = [float(x) for x in re.split(r'[\s,]+', m.group(1).strip())]
    return tuple(v)


grown, same, shrunk, differ_same = [], [], [], []
rows = []
for be, de in zip(bImgs, dImgs):
    bw, bh = int(be.get('width')), int(be.get('height'))
    dw, dh = int(de.get('width')), int(de.get('height'))
    if (bw, bh) == (dw, dh):
        same.append(be.get('id'))
        if be.get(XL) != de.get(XL):
            differ_same.append(be.get('id'))
        continue
    if dw < bw or dh < bh:
        shrunk.append(be.get('id'))
        continue
    grown.append(be.get('id'))
    bu, du = bU.get(be.get('id'), []), dU.get(de.get('id'), [])
    bt, dt = tf(bu[0].get('transform')) if bu else None, tf(du[0].get('transform')) if du else None
    # boxes in base space
    ob = (bt[4], bt[5], bt[4] + bt[0] * bw, bt[5] + bt[3] * bh)
    nt = tuple(v / k for v in dt)
    nb = (nt[4], nt[5], nt[4] + nt[0] * dw, nt[5] + nt[3] * dh)
    ba, _, bmode = alpha_sum(be)
    da, _, dmode = alpha_sum(de)
    ink_b = ba * abs(bt[0] * bt[3])
    ink_d = da * abs(nt[0] * nt[3])
    # ancestors of the base use up to mask
    anc = []
    n = bP.get(bu[0])
    while n is not None and n.tag not in (NS + 'mask', NS + 'pattern', NS + 'svg'):
        anc.append((n.tag.split('}')[1], n.get('transform'), n.get('filter')))
        n = bP.get(n)
    rows.append({'id': be.get('id'), 'bpx': [bw, bh], 'dpx': [dw, dh], 'nuses': [len(bu), len(du)],
                 'bt': bt, 'dt': dt, 'oldbox': ob, 'newbox': nb, 'ink_b': ink_b, 'ink_d': ink_d,
                 'mode': [bmode, dmode], 'anc': anc, 'container': n.tag.split('}')[1] if n is not None else None})
print('grown', len(grown), 'same', len(same), 'shrunk', len(shrunk), 'same-size but differ', len(differ_same), differ_same[:5])
json.dump(rows, open(os.path.join(out, 'rows.json'), 'w'), indent=0)
# summaries
import collections
print('use counts', collections.Counter(tuple(r['nuses']) for r in rows))
print('donor transform shapes', collections.Counter(('ident' if r['dt'] == (1.0, 0.0, 0.0, 1.0, 0.0, 0.0) else ('translate' if r['dt'][:4] == (1.0, 0.0, 0.0, 1.0) else 'other')) for r in rows))
print('base transform shapes', collections.Counter(('ident' if r['bt'] == (1.0, 0.0, 0.0, 1.0, 0.0, 0.0) else ('translate' if r['bt'][:4] == (1.0, 0.0, 0.0, 1.0) else 'other')) for r in rows))
print('containers', collections.Counter(r['container'] for r in rows))
print('ancestors', collections.Counter(tuple(r['anc']) for r in rows).most_common(5))
print('modes', collections.Counter(tuple(r['mode']) for r in rows))
# box containment
worst_out = 0.0
worst_cov = 0.0
for r in rows:
    ob, nb = r['oldbox'], r['newbox']
    outside = max(ob[0] - nb[0], ob[1] - nb[1], nb[2] - ob[2], nb[3] - ob[3])
    worst_out = max(worst_out, outside)
    cov = max(nb[0] - ob[0], nb[1] - ob[1], ob[2] - nb[2], ob[3] - nb[3])
    worst_cov = max(worst_cov, cov)
print('worst new-box excursion outside old (pt):', worst_out, ' worst inset of new inside old (pt):', worst_cov)
# ink
d_abs = sorted(abs(r['ink_d'] - r['ink_b']) for r in rows)
d_rel = sorted(abs(r['ink_d'] - r['ink_b']) / max(r['ink_b'], r['ink_d'], 1e-9) for r in rows)
print('ink abs diff: max', d_abs[-1], 'p99', d_abs[int(len(d_abs) * .99)], 'median', d_abs[len(d_abs) // 2])
print('ink rel diff: max', d_rel[-1], 'p99', d_rel[int(len(d_rel) * .99)], 'median', d_rel[len(d_rel) // 2])
big = sorted(rows, key=lambda r: -abs(r['ink_d'] - r['ink_b']))[:8]
for r in big:
    print('  ', r['id'], r['bpx'], r['dpx'], 'ink', round(r['ink_b'], 4), round(r['ink_d'], 4), 'box', r['oldbox'], r['newbox'])
tot_b = sum(r['ink_b'] for r in rows)
tot_d = sum(r['ink_d'] for r in rows)
print('total ink base', tot_b, 'donor', tot_d)
