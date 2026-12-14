"""compare_render.py <worktree> <b1b-predicted.json> <out.json>
Value check of the final render against PREDICTION.md. For every changed HTML page under
05-publication/mt-preview: tokenise HEAD and working copies into <img>/<figure> open tags (quote-aware scan,
so a raw '>' inside an attribute cannot truncate a tag) and the text between them. The text between tags must be
identical; each differing tag pair is classified; anything unclassified is a FAIL."""
import json, re, subprocess, sys, os
wt, predf, outf = sys.argv[1:]
os.chdir(wt)
pred = json.load(open(predf))
predby = {}
for p in pred:
    predby.setdefault(p['src'], []).append(p)
START = re.compile(r'<(img|figure)\b')
ATTR = re.compile(r'([A-Za-z_:][\w:.-]*)(?:="([^"]*)")?')
def tokens(html):
    out, i = [], 0
    for m in START.finditer(html):
        if m.start() < i: continue  # inside a previous tag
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
        attrs = dict((k, v) for k, v in ATTR.findall(raw[len(m.group(1)) + 1:-1]))
        out.append((m.group(1), raw, attrs))
        i = j + 1
    out.append(('text', html[i:]))
    return out
base = 'books/efnafraedi-2e/05-publication/mt-preview/'
changed = subprocess.run(['git', 'diff', '--name-only', '--', base], capture_output=True, text=True).stdout.split()
pages = [p for p in changed if p.endswith('.html')]
others = [p for p in changed if not p.endswith('.html')]
res = {'pages': len(pages), 'otherFiles': others, 'b1b': 0, 'b1bMismatch': [], 'special': [], 'fail': []}
SPECIAL_IMG = {
  'CNX_Chem_10_03_VapPress1_IS.svg': ('CNX_Chem_10_03_VapPress1_IS.svg', ('1300', '500')),
  'CNX_Chem_20_04_kevpoly_IS.svg': ('CNX_Chem_20_04_kevpoly_IS.svg', ('1300', '897')),
  'CNX_Chem_01_05_Measure_IS.svg': ('CNX_Chem_01_05_Measure.jpg', ('1300', '743')),
  'CNX_Chem_12_04_HPerDcmp_IS.svg': ('CNX_Chem_12_04_HPerDcmp.jpg', ('1000', '315')),
}
BADGE_GONE = {'CNX_Chem_10_03_VapPress1', 'CNX_Chem_12_04_HPerDcmp', 'fs-idm337865984'}
for p in pages:
    old = subprocess.run(['git', 'show', 'HEAD:' + p], capture_output=True, text=True).stdout
    new = open(p, encoding='utf-8').read()
    a, b = tokens(old), tokens(new)
    if len(a) != len(b):
        res['fail'].append({'page': p, 'why': f'token count {len(a)} != {len(b)}'}); continue
    for x, y in zip(a, b):
        if x[0] != y[0]:
            res['fail'].append({'page': p, 'why': 'token kind differs'}); break
        if x[0] == 'text':
            if x[1] != y[1]:
                res['fail'].append({'page': p, 'why': 'text between tags differs', 'old': x[1][:200], 'new': y[1][:200]})
            continue
        if x[1] == y[1]: continue
        ao, an = x[2], y[2]
        if x[0] == 'img':
            so, sn = os.path.basename(ao.get('src', '')), os.path.basename(an.get('src', ''))
            diffkeys = sorted(k for k in set(ao) | set(an) if ao.get(k) != an.get(k))
            if so in SPECIAL_IMG:
                want_src, want_wh = SPECIAL_IMG[so]
                ok = sn == want_src and (an.get('width'), an.get('height')) == want_wh and set(diffkeys) <= {'src', 'width', 'height'}
                res['special'].append({'page': p, 'img': so, 'new_src': sn, 'old_wh': [ao.get('width'), ao.get('height')], 'new_wh': [an.get('width'), an.get('height')], 'diff': diffkeys, 'ok': ok})
                if not ok: res['fail'].append({'page': p, 'why': 'special img not as predicted', 'img': so})
            elif so == sn and set(diffkeys) <= {'width', 'height'}:
                cands = predby.get(so, [])
                hit = any([int(an['width']), int(an['height'])] == c['pred'] and [int(ao['width']), int(ao['height'])] == c['print'] for c in cands)
                if hit: res['b1b'] += 1
                else: res['b1bMismatch'].append({'page': p, 'src': so, 'old': [ao.get('width'), ao.get('height')], 'new': [an.get('width'), an.get('height')], 'cands': [(c['pred'], c['print']) for c in cands]})
            else:
                res['fail'].append({'page': p, 'why': 'img changed outside the prediction', 'src': so, 'diff': diffkeys})
        else:
            fid = ao.get('id', '')
            diffkeys = sorted(k for k in set(ao) | set(an) if ao.get(k) != an.get(k))
            ok = fid in BADGE_GONE and diffkeys == ['data-figure-review'] and 'data-figure-review' not in an
            res['special'].append({'page': p, 'figure': fid, 'diff': diffkeys, 'ok': ok})
            if not ok: res['fail'].append({'page': p, 'why': 'figure tag changed outside the prediction', 'id': fid, 'diff': diffkeys})
json.dump(res, open(outf, 'w'), indent=1, ensure_ascii=False)
print('pages changed', res['pages'], '| other files', len(others), '| b1b imgs matching prediction', res['b1b'],
      '| b1b mismatches', len(res['b1bMismatch']), '| special', sum(1 for s in res['special'] if s['ok']), 'ok of', len(res['special']), '| FAIL', len(res['fail']))
for s in res['special']: print('  ', json.dumps(s, ensure_ascii=False))
for f in res['fail'][:10]: print('FAIL', json.dumps(f, ensure_ascii=False)[:300])
for m in res['b1bMismatch'][:10]: print('MISMATCH', json.dumps(m, ensure_ascii=False)[:300])
