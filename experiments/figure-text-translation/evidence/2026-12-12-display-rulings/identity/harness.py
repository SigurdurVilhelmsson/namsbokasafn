#!/usr/bin/env python3
"""harness.py prep|old|new [--jobs N] [basename ...]   (scratch only; never writes the repo)
prep: figure-prepare.py into work/<b>/; old: compose from the COMMITTED labels, cmp with media; new: compose from work/<b>/new.is.json
Each compose runs in its own copy of the prepared folder (work/<b>/old, work/<b>/new)."""
import json, os, shutil, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
REPO = Path('<repo>'); EXP = REPO/'experiments/figure-text-translation'
BOOK = REPO/'books/efnafraedi-2e'; W = Path(__file__).resolve().parent/'work'; W.mkdir(exist_ok=True)
TMP = Path(__file__).resolve().parent/'tmp'; TMP.mkdir(exist_ok=True)
ENV = dict(os.environ, FIGTEXT_PYLIBS=str(EXP/'pylibs'), PYTHONDONTWRITEBYTECODE='1', TMPDIR=str(TMP))
def run(*a): return subprocess.run(a, cwd=EXP, env=ENV, capture_output=True, text=True)
args = sys.argv[1:]; mode = args.pop(0); jobs = 3; cfg=None
if '--jobs' in args: i = args.index('--jobs'); jobs = int(args[i+1]); del args[i:i+2]
if '--config' in args: i = args.index('--config'); cfg = args[i+1]; del args[i:i+2]
figs = args or sorted(json.load(open(Path(__file__).resolve().parent/'figs.json')))
def prep(b, art):
    o = W/b/'prep'; shutil.rmtree(o, ignore_errors=True); o.mkdir(parents=True)
    r = run('python3','figure-prepare.py',art,'--basename',b,'--out',str(o), *(['--config',cfg] if cfg else []))
    p = json.loads((o/'prepare.json').read_text()) if (o/'prepare.json').exists() else {'error':r.stderr[-400:]}
    c = run('python3','figure-rings.py','census',str(o/'artwork.svg'),'--json')
    try: n = len(json.loads(c.stdout)[0].get('candidates') or [])
    except Exception: n = 'ERR'
    return f"{b}: prepare {'ERROR '+p['error'] if 'error' in p else 'ok'} rings={n}"
def comp(b, which, tr):
    o = W/b/which; shutil.rmtree(o, ignore_errors=True); shutil.copytree(W/b/'prep', o)
    r = run('python3','figure-compose.py','--out',str(o),'--translations',str(tr), *(['--config',cfg] if cfg else []))
    j = json.loads((o/'compose.json').read_text()) if (o/'compose.json').exists() else {'error':(r.stderr or r.stdout)[-400:]}
    if 'error' in j: return f"{b}: compose ERROR {j['error'][:600]}"
    notes = {k:v for k,v in j.items() if isinstance(v,list) and v}
    same = ''
    if which=='old':
        m = BOOK/'media'/f'{b}_IS.svg'; same = 'IDENTICAL' if (o/'translated.svg').read_bytes()==m.read_bytes() else 'DIFFERS'
    if (o/'translated.svg').exists(): pass
    return f"{b}: {which} ok {same} " + json.dumps({k:(v if which=='new' and k in ('overflow','containerErrors','belowSource') else len(v)) for k,v in notes.items()}, ensure_ascii=False)
if mode=='prep':
    r = run('python3','sources.py','--json','efnafraedi-2e',*figs); src = json.loads(r.stdout)
    if cfg:   # FIGSRC: the scratch config's pins, resolved by hand (sources.py reads the repo config)
        trees = json.loads((EXP/'sources.local.json').read_text())['efnafraedi-2e']
        for b,p in json.load(open(cfg))['artworkPins'].items():
            if b in src: src[b] = dict(src[b] or {}, path=str(Path(trees[p['edition']])/p['file']))
    (W/'sources.json').write_text(json.dumps(src,indent=1))
    it = src if isinstance(src,list) else [dict(basename=k,**(v if isinstance(v,dict) else {'path':v})) for k,v in src.items()]
    import re
    miss = [x['basename'] for x in it if not x.get('path') and re.search(r'-[0-9a-f]{4}$', x['basename'])]
    if miss:   # figure-run's lookup-only de-hash fallback
        r2 = json.loads(run('python3','sources.py','--json','efnafraedi-2e',*[re.sub(r'-[0-9a-f]{4}$','',m) for m in miss]).stdout)
        for x in it:
            if x['basename'] in miss: x['path'] = (r2[re.sub(r'-[0-9a-f]{4}$','',x['basename'])] or {}).get('path')
    arts = {x.get('basename') or x.get('name'): x.get('path') or x.get('artwork') for x in it}
    f = lambda b: prep(b, arts[b]) if arts.get(b) else f'{b}: NO ARTWORK'
elif mode=='old': f = lambda b: comp(b,'old',BOOK/'figure-text'/f'{b}.is.json')
elif mode=='new': f = lambda b: comp(b,'new',W/b/'new.is.json')
with ThreadPoolExecutor(jobs) as ex:
    for l in ex.map(f, figs): print(l, flush=True)
print('DONE', mode, len(figs))
