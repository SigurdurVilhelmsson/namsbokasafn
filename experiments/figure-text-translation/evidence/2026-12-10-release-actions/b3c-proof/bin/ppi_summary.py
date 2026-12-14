"""ppi_summary.py <committed.draws.json> <after.draws.json> [<out.json>]
Reads two ppi_walk.py draws files (b3b-72only/scripts/ppi_walk.py; ppi = 72 / pt-per-px on the worse axis, so
px/pt = ppi / 72) and reports the grown images' densities before and after, and every in-mask draw left
under 3.70 px/pt."""
import json, sys
b = json.load(open(sys.argv[1]))['draws']
a = json.load(open(sys.argv[2]))['draws']
assert [x['image'] for x in a] == [x['image'] for x in b], 'draw order differs'
pxpt = lambda x: min(x['ppi']) / 72  # noqa: E731
grown = [(x, y) for x, y in zip(a, b) if x['px'] != y['px']]
inm = [x for x in a if x['in_mask']]
res = {'committed': sys.argv[1], 'after': sys.argv[2], 'draws': len(a), 'inMaskDraws': len(inm),
       'grown': len(grown), 'grownAllInMask': all(x['in_mask'] for x, _ in grown),
       'grownMinPxPerPtAfter': round(min(pxpt(x) for x, _ in grown), 4),
       'grownMaxPxPerPtBefore': round(max(pxpt(y) for _, y in grown), 4),
       'inMaskAtOrAbove3.70After': sum(pxpt(x) >= 3.70 for x in inm),
       'inMaskAtOrAbove3.70Before': sum(pxpt(y) >= 3.70 for y in b if y['in_mask']),
       'inMaskUnder3.70After': [(x['image'], x['px'], round(pxpt(x), 4)) for x in inm if pxpt(x) < 3.70]}
if len(sys.argv) > 3:
    json.dump(res, open(sys.argv[3], 'w'), indent=1)
print(json.dumps(res))
