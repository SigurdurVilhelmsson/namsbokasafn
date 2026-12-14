"""compare_render_b1c.py <worktree> <predict-cnxml.json> <predict-pages.json> <out.json>
Value check of the B1c whole-book render against two blind, independent predictions written before it was
compared: one from the CNXML (keyed by src), one from the pre-render pages (keyed by page and src).
For every changed HTML page under 05-publication/mt-preview: tokenise the HEAD and working copies into
<img>/<figure> open tags (quote-aware scan, so a raw '>' inside an attribute cannot truncate a tag) and the text
between them. The text between tags must be identical; every differing tag must be an <img> whose change both
predictions name, with the same values; every prediction must be realised. Anything else is a FAIL."""
import json, re, subprocess, sys, os, collections
wt, pa_f, pb_f, outf = sys.argv[1:]
os.chdir(wt)
PA = json.load(open(pa_f)); PB = json.load(open(pb_f))
pa = collections.Counter((os.path.basename(p['src']), tuple(p['predicted'])) for p in PA['predictions'])
pb = collections.Counter((p['page'], p['srcOld'], p['srcNew'], tuple(p['old']), tuple(p['new'])) for p in PB['changes'])
START = re.compile(r'<(img|figure)\b')
ATTR = re.compile(r'([A-Za-z_:][\w:.-]*)(?:="([^"]*)")?')
def tokens(html):
    out, i = [], 0
    for m in START.finditer(html):
        if m.start() < i: continue
        j, q = m.end(), None
        while j < len(html):
            c = html[j]
            if q:
                if c == q: q = None
            elif c == '"': q = c
            elif c == '>': break
            j += 1
        out.append(('text', html[i:m.start()]))
        raw = html[m.start():j + 1]
        out.append((m.group(1), raw, dict(ATTR.findall(raw[len(m.group(1)) + 1:-1]))))
        i = j + 1
    out.append(('text', html[i:]))
    return out
base = 'books/efnafraedi-2e/05-publication/mt-preview/'
changed = subprocess.run(['git', 'diff', '--name-only', '--', base], capture_output=True, text=True).stdout.split()
untracked = subprocess.run(['git', 'ls-files', '--others', '--exclude-standard', '--', base], capture_output=True, text=True).stdout.split()
pages = [p for p in changed if p.endswith('.html')]
res = {'pages': len(pages), 'otherFiles': [p for p in changed if not p.endswith('.html')], 'untracked': untracked,
       'actual': [], 'fail': []}
actual = collections.Counter()
for p in pages:
    rel = p[len(base) + len('chapters/'):]
    old = subprocess.run(['git', 'show', 'HEAD:' + p], capture_output=True, text=True).stdout
    new = open(p, encoding='utf-8').read()
    a, b = tokens(old), tokens(new)
    if len(a) != len(b):
        res['fail'].append({'page': rel, 'why': f'token count {len(a)} != {len(b)}'}); continue
    for x, y in zip(a, b):
        if x[0] != y[0]:
            res['fail'].append({'page': rel, 'why': 'token kind differs'}); break
        if x[0] == 'text':
            if x[1] != y[1]: res['fail'].append({'page': rel, 'why': 'text between tags differs', 'old': x[1][:160], 'new': y[1][:160]})
            continue
        if x[1] == y[1]: continue
        ao, an = x[2], y[2]
        diffkeys = sorted(k for k in set(ao) | set(an) if ao.get(k) != an.get(k))
        if x[0] != 'img':
            res['fail'].append({'page': rel, 'why': 'figure tag changed', 'id': ao.get('id'), 'diff': diffkeys}); continue
        if not set(diffkeys) <= {'src', 'width', 'height'}:
            res['fail'].append({'page': rel, 'why': 'img attribute other than src/width/height changed', 'diff': diffkeys}); continue
        so, sn = os.path.basename(ao.get('src', '')), os.path.basename(an.get('src', ''))
        ow, nw = (int(ao['width']), int(ao['height'])), (int(an['width']), int(an['height']))
        rec = {'page': rel, 'srcOld': so, 'srcNew': sn, 'old': list(ow), 'new': list(nw)}
        res['actual'].append(rec); actual[(rel, so, sn, ow, nw)] += 1
# 1) every actual change is predicted by both routes, with the same values
byA = collections.Counter((k[2], k[4]) for k in actual.elements())
for k, n in byA.items():
    if pa[k] != n: res['fail'].append({'why': 'CNXML route disagrees', 'srcNew': k[0], 'new': list(k[1]), 'actual': n, 'predicted': pa[k]})
for k, n in pa.items():
    if byA[k] != n: res['fail'].append({'why': 'CNXML route prediction not realised as predicted', 'src': k[0], 'predicted_wh': list(k[1]), 'predicted': n, 'actual': byA[k]})
for k, n in actual.items():
    if pb[k] != n: res['fail'].append({'why': 'page route disagrees', 'key': [k[0], k[1], k[2], list(k[3]), list(k[4])], 'actual': n, 'predicted': pb[k]})
for k, n in pb.items():
    if actual[k] != n: res['fail'].append({'why': 'page route prediction not realised', 'key': [k[0], k[1], k[2], list(k[3]), list(k[4])], 'predicted': n, 'actual': actual[k]})
res['summary'] = {'pagesChanged': len(pages), 'imgChanges': sum(actual.values()), 'srcChanges': sum(n for k, n in actual.items() if k[1] != k[2]),
                  'predictedCnxml': sum(pa.values()), 'predictedPages': sum(pb.values()), 'fail': len(res['fail'])}
json.dump(res, open(outf, 'w'), indent=1, ensure_ascii=False)
print(json.dumps(res['summary']), '| other files', res['otherFiles'], '| untracked', len(untracked))
for f in res['fail'][:25]: print('FAIL', json.dumps(f, ensure_ascii=False)[:300])
