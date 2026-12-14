"""Summarise the print census (print.mjs), before against after, per surface and book, counting
only pairs where both loads succeeded; and list every fault the after build still has, by page
and id, beside whether the before build had it too.
usage: python3 -I printsum.py <print.json>[,<more.json>...] <summary.json>"""
import collections
import json
import sys

srcs, dst = sys.argv[1].split(','), sys.argv[2]
good = lambda r: not r.get('error')
recs = collections.defaultdict(dict)
for path in srcs:
    for r in json.load(open(path, encoding='utf-8')):
        slot = recs[(r['url'], r['surface'])]
        # a later record replaces an earlier one unless it failed where the earlier one succeeded
        if r['build'] not in slot or good(r) or not good(slot[r['build']]):
            slot[r['build']] = r

LIMIT = {'reader': 642, 'print': 627}
agg = collections.defaultdict(collections.Counter)
not_covered, still, fixed, worse = [], [], [], []
for (url, surf), pair in sorted(recs.items()):
    b, a = pair.get('before'), pair.get('after')
    if not (b and a and good(b) and good(a)):
        not_covered.append([url, surf, [(k, (v.get('error') or '')[:80]) for k, v in pair.items() if not good(v)]])
        continue
    book = url.split('/')[2] if surf == 'print' else url.split('/')[1]
    for side, r in (('before', b), ('after', a)):
        c = agg[f'{surf}|{book}|{side}']
        c['pages'] += 1
        c['tables'] += len(r['tables'])
        c['tables_cut'] += sum(t['cut'] > 0 for t in r['tables'])
        for k in ('total', 'drawn', 'hidden', 'outside'):
            c['formulas_' + k] += r['formulas'][k]
        c['images'] += r['images']['total']
        c['images_drawn'] += r['images']['drawn']
        c['pages_wider_than_page'] += r['docWidth'] > LIMIT[surf]
    cut_b = {t['id']: t['cut'] for t in b['tables'] if t['cut'] > 0}
    cut_a = {t['id']: t['cut'] for t in a['tables'] if t['cut'] > 0}
    for tid, px in cut_a.items():
        still.append({'url': url, 'surface': surf, 'what': 'table cut', 'id': tid, 'px': px, 'before_too': tid in cut_b})
    for tid in set(cut_b) - set(cut_a):
        fixed.append({'url': url, 'surface': surf, 'what': 'table cut', 'id': tid})
    if a['formulas']['outside']:
        still.append({'url': url, 'surface': surf, 'what': 'formulas past the right edge', 'n': a['formulas']['outside'], 'before': b['formulas']['outside']})
    if a['formulas']['hidden']:
        still.append({'url': url, 'surface': surf, 'what': 'formulas not drawn', 'n': a['formulas']['hidden'], 'of': a['formulas']['total'], 'before': b['formulas']['hidden']})
    if a['images']['drawn'] < a['images']['total']:
        still.append({'url': url, 'surface': surf, 'what': 'images not drawn', 'n': a['images']['total'] - a['images']['drawn'], 'before': b['images']['total'] - b['images']['drawn']})
    if a['docWidth'] > LIMIT[surf]:
        still.append({'url': url, 'surface': surf, 'what': 'page wider than the print area', 'px': a['docWidth'], 'before': b['docWidth']})
    if (set(cut_a) - set(cut_b)) or a['formulas']['outside'] > b['formulas']['outside'] or a['images']['drawn'] < b['images']['drawn'] or a['formulas']['drawn'] < b['formulas']['drawn']:
        worse.append(url)

out = {'pairs_expected': len(recs), 'not_covered': not_covered, 'per_surface_book': {k: dict(v) for k, v in sorted(agg.items())},
       'still_in_after': still, 'fixed_tables': fixed, 'worse_in_after': worse}
json.dump(out, open(dst, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('pairs', len(recs), 'not covered', len(not_covered), [n[0] for n in not_covered])
for k, v in sorted(agg.items()):
    print(k, dict(v))
print('worse in after:', worse)
print('tables fixed:', len(fixed))
print('still in after:')
for s in still:
    print(' ', s)
