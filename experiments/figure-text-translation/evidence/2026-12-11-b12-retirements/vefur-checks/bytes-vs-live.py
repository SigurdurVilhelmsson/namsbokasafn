"""By bytes: the release's mt-preview tree against the lane's copy of chemistry (= live).
Usage: python3 -I bytes-vs-live.py <release mt-preview> <lane static/content/efnafraedi-2e>"""
import sys, os, json, hashlib
rel, lane = sys.argv[1], sys.argv[2]
def h(p): return hashlib.sha256(open(p, 'rb').read()).hexdigest()
def kind(r):
    if r.endswith('.html'): return 'pages'
    if '/images/' in r: return 'images'
    return 'other'
res = {}
for dp, dn, fn in os.walk(rel):
    for f in fn:
        r = os.path.relpath(os.path.join(dp, f), rel)
        if f == '.gitkeep': continue
        k = kind(r); d = res.setdefault(k, {'changed': 0, 'new': 0, 'unchanged': 0, 'files': {}})
        lp = os.path.join(lane, r)
        st = 'new' if not os.path.isfile(lp) else ('unchanged' if h(lp) == h(os.path.join(dp, f)) else 'changed')
        d[st] += 1
        if k == 'other': d['files'][r] = st
print(json.dumps(res, indent=1))
