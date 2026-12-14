"""analyse.py <measure.json> <cnxml-inline-media.json> <os-media.json> <os-68.json> <out.json>
Join each measured in-paragraph drawing (span.scaled-down img) to its CNXML class and to OpenStax's drawn width
(desktop 1280, phone 390), and answer: does the ruled 60% cap move B7's scaled-down-30 drawings; what does it do to
the cause-1 drawings, the table cells, and in dark mode."""
import json, sys, collections
M = json.load(open(sys.argv[1])); C = json.load(open(sys.argv[2])); OSM = json.load(open(sys.argv[3])); OS68 = json.load(open(sys.argv[4]))
cls = collections.defaultdict(set)
for r in C: cls[r['src']].add(r['cls'] or '-')
osw = {}  # (page, file) -> {vp: w}; file = our published basename
for r in OSM:
    if isinstance(r.get('os'), dict): osw.setdefault((r['page'].replace('.html', ''), r['file']), {})[r['vp']] = r['os']['w']
for r in OS68:
    if isinstance(r.get('os'), dict): osw.setdefault(('*', r['file']), {})[r['vp']] = r['os']['w']
def os_for(page, src, vp):
    v = osw.get((page, src)) or osw.get(('*', src))
    return v.get('desktop' if vp == 1280 else 'phone') if v and vp in (1280, 390) else None
by = collections.defaultdict(dict)
for r in M: by[(r['page'], r['idx'], r['vp'])][(r['variant'], r['theme'])] = r
rows = []
for (page, idx, vp), arms in sorted(by.items()):
    v0 = arms[('V0', 'light')]; v1 = arms[('V1', 'light')]; v2 = arms[('V2', 'light')]; v1d = arms[('V1', 'dark')]
    k = '/'.join(sorted(cls.get(v0['src'], {'?'})))
    o = os_for(page, v0['src'], vp)
    rows.append({'page': page, 'idx': idx, 'vp': vp, 'src': v0['src'], 'cls': k, 'inTd': v0['inTd'], 'widthAttr': v0['widthAttr'],
                 'cbW': v0['cbW'], 'V0': v0['rendered'], 'V1': v1['rendered'], 'V2': v2['rendered'], 'V1dark': v1d['rendered'],
                 'maxV1light': v1['maxWidth'], 'maxV1dark': v1d['maxWidth'], 'os': o})
json.dump(rows, open(sys.argv[5], 'w'), indent=1)
imgs = {(r['page'], r['idx']) for r in rows}
print('drawings', len(imgs), '| classes', collections.Counter(next(r['cls'] for r in rows if (r['page'], r['idx']) == i) for i in imgs))
print('\nQ1 B7 (scaled-down-30): drawings whose width V1 changes, per viewport')
for vp in (1280, 414, 390, 375, 360, 320):
    b7 = [r for r in rows if r['vp'] == vp and r['cls'] == 'scaled-down-30']
    ch = [r for r in b7 if abs(r['V1'] - r['V0']) > 0.5]
    print(f'  {vp}: {len(ch)} of {len(b7)} move', [(r['src'][:28], r['V0'], r['V1'], r['os']) for r in ch][:4])
print('\nQ2 cause 1 (ICETable5, notiso1, notiso2): V0 / V1 / OpenStax')
for r in rows:
    if any(s in r['src'] for s in ('ICETable5', 'notiso1', 'notiso2')) and r['vp'] in (1280, 390):
        print(f"  {r['vp']} {r['src'][:30]:30s} V0 {r['V0']:6.1f} V1 {r['V1']:6.1f} OS {r['os']}  box {r['cbW']}")
print('\nQ3 table cells: V0 / V1 / V2 against OpenStax (ratio to OpenStax), per viewport')
for vp in (1280, 390, 320):
    td = [r for r in rows if r['vp'] == vp and r['inTd']]
    def stat(key):
        rs = [r[key] / r['os'] for r in td if r['os']]
        return (round(min(rs), 2), round(sorted(rs)[len(rs) // 2], 2), round(max(rs), 2)) if rs else None
    print(f'  {vp}: n={len(td)} V0 {stat("V0")} V1 {stat("V1")} V2 {stat("V2")}  (min, median, max)')
    shrink = [(r['src'][:26], r['widthAttr'], r['cbW'], r['V1']) for r in td if r['V1'] < 0.6 * r['widthAttr'] - 1]
    print(f'     V1 below 0.6 x its width attribute (a cell shrinking around its own image): {len(shrink)}', shrink[:4])
print('\nQ4 dark mode: computed max-width under V1', collections.Counter((r['maxV1light'], r['maxV1dark']) for r in rows))
print('   dark width differs from light under V1:', sum(1 for r in rows if abs(r['V1dark'] - r['V1']) > 0.5))
print('\nOther in-paragraph drawings (not B7, not in a table): V0 / V1 against OpenStax at 1280 and 390')
for vp in (1280, 390):
    oth = [r for r in rows if r['vp'] == vp and not r['inTd'] and r['cls'] != 'scaled-down-30']
    def stat(key):
        rs = [r[key] / r['os'] for r in oth if r['os']]
        return (len(rs), round(min(rs), 2), round(sorted(rs)[len(rs) // 2], 2), round(max(rs), 2)) if rs else None
    print(f'  {vp}: n={len(oth)} with OS={stat("V0")[0]} V0 {stat("V0")[1:]} V1 {stat("V1")[1:]}')
