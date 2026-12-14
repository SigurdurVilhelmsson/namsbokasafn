# For each of the 11 segments, the rendered element's text (keyed on its id) vs the accepted text with markers resolved; and every changed id listed.
import json, re, subprocess, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # iddiff.py sits beside this file
from iddiff import ids  # noqa
WT = sys.argv[1]; P = 'books/efnafraedi-2e/05-publication/mt-preview/chapters/17/'
src = json.load(open(os.path.join(WT, 'experiments/fable-editor-trial/layer-sources.json')))['segments']
exp = {}
for k in ['ch17/m68822', 'ch17/m68823', 'ch17/m68824']: exp.update(src[k]['expect'])
def plain(t):
    for _ in range(4):
        t = re.sub(r'\[\[term:([^|\]]*(?:\[\[[^\]]*\]\][^|\]]*)*)\|[^\]]*\]\]', r'\1', t)
        t = re.sub(r'\[\[(?:i|b|sub|sup|u):((?:[^\[\]]|\[(?!\[))*)\]\]', r'\1', t)
    return re.sub(r'\s+', ' ', t).strip()
pages = {}
for f in os.listdir(os.path.join(WT, P)):
    if not f.endswith('.html'): continue
    new = open(os.path.join(WT, P, f), encoding='utf-8').read()
    old = subprocess.run(['git', '-C', WT, 'show', 'HEAD:' + P + f], capture_output=True, text=True).stdout
    a, _ = ids(old); b, _ = ids(new)
    pages[f] = (a, b)
    ch = sorted(k for k in b if k in a and a[k] != b[k])
    if ch: print(f, 'changed ids:', ch)
for sid, t in exp.items():
    el = sid.split(':')[-1].removesuffix('-term')
    hits = [(f, b[el]) for f, (a, b) in pages.items() if el in b]
    for f, txt in hits:
        print(sid.split(':')[-1], f[:14], 'EQUAL' if plain(t) in txt or txt in plain(t) else 'DIFF', '' if (plain(t) in txt or txt in plain(t)) else '\n   want: ' + plain(t)[:200] + '\n   page: ' + txt[:200])
    if not hits: print(sid.split(':')[-1], 'no element with that id on any page')
print('--- second pass: xref and the (e. …) gloss allowed; first divergence shown')
segs = {sid.split(':')[-1].removesuffix('-term') for sid in exp}
for sid, t in exp.items():
    el = sid.split(':')[-1].removesuffix('-term')
    for f, (a, b) in pages.items():
        if el not in b: continue
        want = re.sub(r'\[\[xref:[^\]]*\]\]', '\x00', plain(t)); page = re.sub(r' \(e\. [^)]*\)', '', b[el])
        pat = '^' + '.*?'.join(map(re.escape, want.split('\x00'))) + '$'
        ok = re.match(pat, page) is not None
        if not ok:
            i = next((j for j, (x, y) in enumerate(zip(want, page)) if x != y), min(len(want), len(page)))
            print(el, 'DIFF at', i, '| want:', want[max(0, i-40):i+60], '| page:', page[max(0, i-40):i+60])
        else: print(el, f[:14], 'EQUAL (xref/gloss allowed)')
print('--- changed ids that are not one of the 11: ancestors?')
for f, (a, b) in pages.items():
    for k in sorted(x for x in b if x in a and a[x] != b[x] and x not in segs):
        anc = [s for s in segs if s in b and b[s] and b[s] in b[k]]
        print(f[:14], k, 'contains', anc if anc else 'NONE of the 11')
