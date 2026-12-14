"""rings_crosstab.py <committed.svg> <after.svg> <out.json>
Every image-backed mask's ring statistic (figrings._ring_from_png) before and after, cross-tabulated:
scannable at 1 px/pt or under the detector's 4 px minimum, a hit (>= RING_BYTES on a side) or not, before
and after; the after-hits by their smaller side; and the page-sized mask-1 on both sides."""
import collections, json, sys
sys.path.insert(0, '/home/siggi/dev/repos/namsbokasafn-efni/experiments/figure-text-translation')
sys.path.insert(0, '/home/siggi/dev/repos/namsbokasafn-efni/experiments/figure-text-translation/pylibs')
import figrings  # noqa: E402
src = open('/home/siggi/.cache/namsbokasafn-audit/2026-12-10-b1b3/electrolys-build/scratch/bin/rings.py').read()
ns = {}
exec(compile(src.replace('\nmain()\n', '\n'), 'rings.py', 'exec'), ns)  # reuse masks(), never main()
def rings_all(path):
    text = open(path, encoding='utf-8').read()
    out = {}
    for mid, (ref, el, u) in ns['masks'](text).items():
        ring, (w, h) = figrings._ring_from_png(el.get(ns['XL']).split('base64,', 1)[1], u.get('filter'))
        out[mid] = (ref, w, h, ring)
    return out
b, a = rings_all(sys.argv[1]), rings_all(sys.argv[2])
hit = lambda r: r is not None and any(v >= figrings.RING_BYTES for v in r.values())  # noqa: E731
tab = collections.Counter()
for m in b:
    tab[('base-scannable' if b[m][3] is not None else 'base-under-4px', 'base-hit' if hit(b[m][3]) else 'base-no',
         'after-hit' if hit(a[m][3]) else 'after-no')] += 1
hits = [m for m in a if hit(a[m][3])]
res = {'before': sys.argv[1], 'after': sys.argv[2], 'crosstab': {' / '.join(k): v for k, v in sorted(tab.items())},
       'afterHitsBySmallerSide': dict(sorted(collections.Counter(min(a[m][1], a[m][2]) for m in hits).items())),
       'mask1': {'before': b['mask-1'][1:], 'after': a['mask-1'][1:]}}
json.dump(res, open(sys.argv[3], 'w'), indent=1)
print(json.dumps(res))
