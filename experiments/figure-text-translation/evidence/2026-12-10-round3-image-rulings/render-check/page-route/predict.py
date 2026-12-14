"""Match every outside-figure <img> on the pinned pre-render pages to its CNXML <media> in
03-translated/mt-preview, then apply the B1c rule as specified.

Inputs: pages.json (scan_pages.py), cnxml.json (scan_cnxml.py).
Output: prediction.json
"""
import json
import os
import sys
from collections import Counter, defaultdict
from fractions import Fraction

from PIL import Image

WT = '/home/siggi/.cache/namsbokasafn-audit/2026-12-10-b1b3/wt-release'
SRC_MEDIA = os.path.join(WT, 'books/efnafraedi-2e/01-source/media')
MAPPING = os.path.join(WT, 'books/efnafraedi-2e/media/image-mapping.json')
RASTER = ('.jpg', '.jpeg', '.png', '.gif')
RETIRED = {'CNX_Chem_18_05_AmmonDeriv_img', 'CNX_Chem_07_06_CHCl3_img', 'CNX_Chem_15_03_hydronium_img'}

pages = json.load(open(sys.argv[1]))
cnx = json.load(open(sys.argv[2]))
OUT = sys.argv[3]

output_names = {r['outputName'] for r in json.load(open(MAPPING))}


def base(src):
    return src.replace('\\', '/').rsplit('/', 1)[-1]


def chap_of_page(rel):
    d = rel.split('/', 1)[0]
    return 'appendices' if d == 'appendices' else 'ch' + d


def half_up(q):
    # q is a Fraction >= 0 ; JavaScript Math.round for positives = floor(q + 1/2)
    return int((q + Fraction(1, 2)) // 1)


def natural_size(fname):
    path = os.path.join(SRC_MEDIA, fname)
    if not os.path.exists(path):
        return None
    with Image.open(path) as im:
        w, h = im.size
        fmt = im.format
        orient = None
        try:
            orient = im.getexif().get(0x0112)
        except Exception as e:  # noqa
            orient = f'error:{e}'
        nframes = getattr(im, 'n_frames', 1)
    sw, sh = (h, w) if (fmt == 'JPEG' and orient in (5, 6, 7, 8)) else (w, h)
    return {'raw': [w, h], 'format': fmt, 'orientation': orient, 'natural': [sw, sh],
            'n_frames': nframes}


media_out = [m for m in cnx['media'] if not m['in_figure']]
by_id = defaultdict(list)
for m in cnx['media']:
    by_id[m['id']].append(m)
by_chap_base = defaultdict(list)
for m in media_out:
    by_chap_base[(m['chap'], base(m['images'][0]['src']))].append(m)

recs = [r for r in pages['records'] if not r['in_figure']]
results = []
used = Counter()
for r in recs:
    a = r['attrs']
    pb = base(a['src'])
    chap = chap_of_page(r['page'])
    parent_tag, parent_id, parent_cls = r['chain'][-1]
    match, method = None, None
    # the CNXML basename we expect: the page's own, or, for a retired drawing, its .jpg
    stem = pb[:-len('_IS.svg')] if pb.endswith('_IS.svg') else None
    expect = {pb}
    if stem in RETIRED:
        expect.add(stem + '.jpg')
    if parent_tag == 'div' and parent_id:
        cands = [m for m in by_id.get(parent_id, []) if not m['in_figure']]
        if len(cands) == 1:
            match, method = cands[0], 'wrapper-div-id'
    if match is None:
        cands = [m for e in expect for m in by_chap_base.get((chap, e), [])]
        html_ids = [i for _, i, _ in r['chain'] if i]
        if len(cands) > 1:
            narrowed = [m for m in cands if any(i in [x for _, x, _ in m['ancestors']] for i in html_ids[-1:])]
            if len(narrowed) == 1:
                cands, method = narrowed, 'src+nearest-ancestor-id'
        if len(cands) == 1:
            match = cands[0]
            method = method or 'src-in-chapter-unique'
    rec = {'page': r['page'], 'line': r['line'], 'src_old': pb, 'width_old': a.get('width'),
           'height_old': a.get('height'), 'parent': [parent_tag, parent_id, parent_cls],
           'method': method}
    if match is None:
        rec['error'] = 'no unique CNXML match'
        results.append(rec)
        continue
    key = (match['module'], match['id'])
    used[key] += 1
    cb = base(match['images'][0]['src'])
    rec.update({'module': match['module'], 'media_id': match['id'], 'cnxml_class_raw': match['class_raw'],
                'cnxml_src': cb, 'cnxml_image_attrs': match['images'][0],
                'nearest_cnxml_ancestor': match['ancestors'][0][:2]})
    # src after render: the CNXML src basename (inject already swapped translated copies)
    src_new = cb
    rec['src_new'] = src_new
    rec['src_matches_cnxml'] = (cb == pb)
    translated = src_new in output_names
    ext = os.path.splitext(src_new)[1].lower()
    cls = match['class_raw']
    cls_t = cls.strip() if cls is not None else None
    rec['translated'] = translated
    rec['raster'] = ext in RASTER
    nat = natural_size(src_new) if ext in RASTER else None
    rec['natural'] = nat
    if translated:
        rec['rule'] = 'rule1-translated-unchanged'
    elif ext in RASTER and cls_t == 'scaled-down':
        if nat is None:
            rec['rule'] = 'rule2-BUT-NO-SOURCE-FILE'
        else:
            nw, nh = nat['natural']
            w_new = half_up(Fraction(3, 5) * nw)
            q = Fraction(w_new * nh, nw)
            h_new = half_up(q)
            rec['rule'] = 'rule2-scaled-down-raster'
            rec['new'] = [w_new, h_new]
            rec['height_exact'] = str(q)
            rec['height_tie'] = (q - int(q)) == Fraction(1, 2)
            # floating-point cross-checks (JS-like double arithmetic, two operation orders)
            import math
            fw = math.floor(0.6 * nw + 0.5)
            fh1 = math.floor(fw * nh / nw + 0.5)
            fh2 = math.floor(fw * (nh / nw) + 0.5)
            rec['float_check'] = [fw, fh1, fh2]
    else:
        rec['rule'] = 'rule3-keeps-previous'
    results.append(rec)

unmatched_media = [(m['chap'], m['module'], m['id'], base(m['images'][0]['src'])) for m in media_out
                   if used[(m['module'], m['id'])] == 0]
multi = [(k, v) for k, v in used.items() if v > 1]
json.dump({'results': results, 'unmatched_media': unmatched_media, 'multi_used': multi},
          open(OUT, 'w'), ensure_ascii=False, indent=1)
print('outside-figure imgs:', len(recs))
print('methods:', Counter(x['method'] for x in results))
print('errors:', sum(1 for x in results if 'error' in x))
print('unmatched CNXML outside-figure media:', len(unmatched_media), unmatched_media[:5])
print('CNXML media used more than once:', multi[:5])
print('rules:', Counter(x.get('rule') for x in results))
print('src mismatches (page vs CNXML):', [(x['page'], x['src_old'], x['cnxml_src']) for x in results
                                         if 'cnxml_src' in x and not x['src_matches_cnxml']])
