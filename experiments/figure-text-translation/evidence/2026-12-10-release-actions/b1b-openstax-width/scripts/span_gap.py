"""span_gap.py <b1b-openstax-width dir>: how much larger than openstax.org our reader can draw the in-paragraph
scaled-down drawings (our span.scaled-down) once B1b sizes them. OpenStax's drawn width is MEASURED (os-media.json).
Ours is COMPUTED, not measured: B1b's width W (b1b-predicted.json) capped by the container, because vefur's only cap
on these images is Tailwind preflight's img { max-width: 100% } (its 60% rule covers .media-inline.scaled-down only).
The container width is not measured either, so it is bracketed: our column (784 desktop, 318 phone, display census)
as the upper bound and the column less 64 px as a lower bound; the result is reported at both."""
import json, sys
D = sys.argv[1]
os_rows = [r for r in json.load(open(f'{D}/os-media.json')) if r.get('role') == 'target']
pred = {p['src']: p for p in json.load(open(f'{D}/b1b-predicted.json'))}
COL = {'desktop': 784, 'phone': 318}
out = {}
for vp in ('desktop', 'phone'):
    rows = []
    for r in os_rows:
        if r['vp'] != vp or r['os']['cls'] != 'scaled-down': continue
        p = pred[r['file']]
        assert p['rule'] == 'x0.6', (r['file'], p['rule'])
        W = p['pred'][0]
        hi, lo = min(W, COL[vp]), min(W, COL[vp] - 64)
        rows.append({'file': r['file'], 'natural': r['os']['nw'], 'box': r['os']['boxContentW'], 'os_w': r['os']['w'],
                     'W': W, 'ours_hi': hi, 'ours_lo': lo, 'ratio_hi': round(hi / r['os']['w'], 2), 'ratio_lo': round(lo / r['os']['w'], 2)})
    out[vp] = {'n': len(rows),
               'over10pct_at_upper': sum(1 for x in rows if x['ratio_hi'] > 1.10),
               'over10pct_at_lower': sum(1 for x in rows if x['ratio_lo'] > 1.10),
               'over50pct_at_lower': sum(1 for x in rows if x['ratio_lo'] > 1.50),
               'max_ratio_hi': max(x['ratio_hi'] for x in rows), 'rows': rows}
    print(vp, {k: v for k, v in out[vp].items() if k != 'rows'})
json.dump(out, open(f'{D}/span-gap.json', 'w'), indent=1)
