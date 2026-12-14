"""The second, rougher term count: for each matchable ruling of the 2026-11-02 ruling set (no sense-restricted one),
the share of segments using its English term whose Icelandic carries the ruled word, July's MT (old) against the
Fable layer (new), over segment ids common to both. Read-only; reads both vintages from git.
usage: python3 ruled-word-count.py <tree holding #985's measure.py> <ruling-set json> <new ref> <out json>"""
import sys,json,os,collections,re
T,RS,NEWREF,OUT=[os.path.abspath(a) if i!=2 else a for i,a in enumerate(sys.argv[1:5])]; os.chdir(T); sys.path.insert(0,T+'/experiments/terminology-consistency'); sys.dont_write_bytecode=True
import measure as M
d=json.load(open(RS))
R=[r for r in d['rulings'] if r['matchable'] and not r.get('sense')]
OLD,NEW='9a69414d5',NEWREF; B='efnafraedi-2e'
segs={'old':[], 'new':[]}
chs=['ch%02d'%i for i in range(0,22)]+['appendices']
for ch in chs:
    mods=sorted({n.split('-segments')[0] for n in M.git_ls(NEW,f'books/{B}/02-mt-fable/{ch}') if n.endswith('-segments.is.md') and n.startswith('m')})
    for m in mods:
        o=M.load_vintage(OLD,B,ch,m); n=M.load_vintage(NEW,B,ch,m,'02-mt-fable')
        common=(o[0].keys()&o[1].keys())&(n[0].keys()&n[1].keys())
        for k in common:
            for v,(e,i) in(('old',o),('new',n)): segs[v].append((ch,m,k,M.plain(e[k]),i[k]))
print('common segments',len(segs['old']),len(segs['new']))
toks={v:[[t for t in re.findall(r'\w+',M.plain(s[4]).lower())] for s in segs[v]] for v in segs}
def carr(tk,words): return bool(words) and all(any(M.word_matches(t,f) for t in tk for f in M.word_forms(w)) for w in words)
rows=[]
pats=[]
allen=[]
for r in R:
    forms=[f for f in r['en']]
    pats.append((r,[M.en_pattern(M.norm_en(f)) for f in forms],M.stems(r['is']),[M.stems(c) for c in r['competitors']]))
for r,ps,st,comps in pats:
    # english longer rulings containing this one are left in, the same for both vintages
    row={'en':r['en'][0],'is':r['is'],'comp':r['competitors']}
    for v in('old','new'):
        n=ok=cp=0
        for s,tk in zip(segs[v],toks[v]):
            if not any(p and p.search(s[3]) for p in ps): continue
            n+=1; a=carr(tk,st); ok+=a
            if not a and any(carr(tk,c) for c in comps): cp+=1
        row[v]=(n,ok,cp)
    rows.append(row)
json.dump(rows,open(OUT,'w'),ensure_ascii=False,indent=0)
for v in('old','new'): print(v,'segment-uses',sum(r[v][0] for r in rows),'carry ruled word',sum(r[v][1] for r in rows),'carry a listed competitor instead',sum(r[v][2] for r in rows))
u=[r for r in rows if r['old'][0] and r['new'][0]]
f=lambda r,v:r[v][1]/r[v][0]
print('rulings used',len(u),'new share higher',sum(f(r,'new')>f(r,'old')+1e-9 for r in u),'equal',sum(abs(f(r,'new')-f(r,'old'))<1e-9 for r in u),'lower',sum(f(r,'new')<f(r,'old')-1e-9 for r in u))
w=sorted([r for r in u if f(r,'new')<f(r,'old')-1e-9],key=lambda r:(r['new'][1]/r['new'][0]-r['old'][1]/r['old'][0])*r['new'][0])
for r in w[:25]: print('  worse',r['en'],'→',r['is'],r['old'],r['new'],r['comp'])
c=sorted([r for r in u if r['new'][2]],key=lambda r:-r['new'][2])
for r in c[:15]: print('  competitor in Fable',r['en'],'→',r['is'],r['comp'],r['old'],r['new'])
