"""rings.py <out.json> <label>=<svg> ...

Effect proof, item 5: the §C140 ⑩ ring census on the committed copy and on the maskSupersample copy, the
population that census actually examines, an independent direct scan of EVERY image-backed mask, and a
planted ring in the page-sized mask (source-17) as the positive control, read by both instruments.

  stock census  = figrings.find_candidates (what figure-rings.py census runs), unmodified;
  examined      = image-backed masks whose <use> carries no transform and whose image is >= 4 px on both
                  sides, i.e. the masks find_candidates computes a ring for at all (its own filter);
  direct scan   = figrings._ring_from_png over every image-backed mask, transform or not, at the census's
                  own threshold figrings.RING_BYTES;
  direct scan 5 = the same, counting only images of at least 5 px on both sides. At exactly 4 px the
                  detector's inner row is EMPTY (range(2, w - 2)), its mean is 0.0, and the "ring" is just the
                  outer row's mean: any 4 px mask with edge alpha >= RING_BYTES reads as a ring. Under 4 px
                  it returns None. So 4 px is a blind zone where every hit is an artefact.

The planted ring: the outer row and column of source-17's PNG set to alpha 255 (RGB kept), everything else
untouched, re-encoded and spliced back by exact string replacement; nothing else in the file changes.
Writes only the json (and nothing in the repo).
"""
import base64
import io
import json
import re
import sys
import xml.etree.ElementTree as ET

sys.path.insert(0, '/home/siggi/dev/repos/namsbokasafn-efni/experiments/figure-text-translation')
sys.path.insert(0, '/home/siggi/dev/repos/namsbokasafn-efni/experiments/figure-text-translation/pylibs')
import figrings  # noqa: E402
from PIL import Image  # noqa: E402

SVG = '{http://www.w3.org/2000/svg}'
XL = '{http://www.w3.org/1999/xlink}href'
PLANT = 'source-17'
MIN_SIDE = 5


def masks(text):
    root = ET.fromstring(text)
    ids = {e.get('id'): e for e in root.iter() if e.get('id')}
    out = {}
    for m in root.iter(SVG + 'mask'):
        for u in m.iter(SVG + 'use'):
            ref = (u.get(XL) or '')[1:]
            el = ids.get(ref)
            if el is not None and el.tag == SVG + 'image':
                out[m.get('id')] = (ref, el, u)
    return out


def measure(text):
    cands, _ = figrings.find_candidates(text)
    ms = masks(text)
    examined, scan = [], {}
    for mid, (ref, el, u) in ms.items():
        b64 = el.get(XL).split('base64,', 1)[1]
        ring, (w, h) = figrings._ring_from_png(b64, u.get('filter'))
        if ring is not None and not u.get('transform'):
            examined.append(mid)
        if ring is not None and any(v >= figrings.RING_BYTES for v in ring.values()):
            scan[mid] = {'image': ref, 'px': [w, h], 'ring': ring, 'transformed': bool(u.get('transform'))}
    scan5 = {m: v for m, v in scan.items() if min(v['px']) >= MIN_SIDE}
    return {'imageMasks': len(ms), 'stockCandidates': [c.mask for c in cands],
            'directScan5Hits': len(scan5), 'directScan5': sorted(scan5),
            'directScanHitsBySmallerSide': {str(n): sum(1 for v in scan.values() if min(v['px']) == n)
                                            for n in sorted({min(v['px']) for v in scan.values()})},
            'stockRefused': [c.mask for c in cands if c.refuse],
            'examinedByStock': len(examined), 'examinedMasks': examined[:10],
            'directScanHits': len(scan), 'directScan': scan}


def plant(text):
    el_tag = re.search(r'<image id="' + PLANT + r'"(?:[^>"\']|"[^"]*"|\'[^\']*\')*>', text).group(0)
    b64 = re.search(r'base64,([^"]*)"', el_tag).group(1)
    im = Image.open(io.BytesIO(base64.b64decode(b64))).convert('RGBA')
    w, h = im.size
    px = im.load()
    for x in range(w):
        for y in (0, h - 1):
            r, g, b, _ = px[x, y]
            px[x, y] = (r, g, b, 255)
    for y in range(h):
        for x in (0, w - 1):
            r, g, b, _ = px[x, y]
            px[x, y] = (r, g, b, 255)
    buf = io.BytesIO()
    im.save(buf, 'PNG')
    new = el_tag.replace(b64, base64.b64encode(buf.getvalue()).decode(), 1)
    assert text.count(el_tag) == 1 and new != el_tag
    return text.replace(el_tag, new, 1), [w, h]


def main():
    res = {'ringBytes': figrings.RING_BYTES, 'plant': PLANT, 'files': {}}
    for arg in sys.argv[2:]:
        label, path = arg.split('=', 1)
        text = open(path, encoding='utf-8').read()
        un = measure(text)
        planted, size = plant(text)
        pl = measure(planted)
        mid17 = next(m for m, (ref, _, _) in masks(text).items() if ref == PLANT)
        res['files'][label] = {
            'path': path, 'unplanted': un, 'planted': pl, 'plantMask': mid17, 'plantPx': size,
            'stockCatchesPlant': mid17 in pl['stockCandidates'] and mid17 not in un['stockCandidates'],
            'directScanCatchesPlant': mid17 in pl['directScan'] and mid17 not in un['directScan'],
            'directScan5CatchesPlant': mid17 in pl['directScan5'] and mid17 not in un['directScan5'],
            'directScanOtherwiseUnchanged': {k: v for k, v in pl['directScan'].items() if k != mid17}
            == {k: v for k, v in un['directScan'].items() if k != mid17}}
        f = res['files'][label]
        print(f"{label:22s} image-masks {un['imageMasks']}  examined-by-stock {un['examinedByStock']} "
              f"{un['examinedMasks']}  stock-candidates {len(un['stockCandidates'])}  "
              f"direct-scan-hits {un['directScanHits']} (by smaller side {un['directScanHitsBySmallerSide']}); "
              f"direct-scan >=5px hits {un['directScan5Hits']}")
        print(f"{'':22s} PLANT {PLANT} ({f['plantMask']}, {size[0]}x{size[1]} px): stock-candidates "
              f"{pl['stockCandidates']} -> stock catches: {f['stockCatchesPlant']};  direct-scan-hits "
              f"{pl['directScanHits']} -> direct scan catches: {f['directScanCatchesPlant']}; >=5px hits "
              f"{pl['directScan5Hits']} {pl['directScan5']} -> catches: {f['directScan5CatchesPlant']}, "
              f"others unchanged: {f['directScanOtherwiseUnchanged']}")
        if un['directScan']:
            print(f"{'':22s} unplanted direct-scan hits: "
                  + json.dumps({k: (v['image'], v['px'], v['ring'], v['transformed'])
                                for k, v in list(un['directScan'].items())[:12]}))
    json.dump(res, open(sys.argv[1], 'w'), indent=1)
    print('# ->', sys.argv[1])


main()
