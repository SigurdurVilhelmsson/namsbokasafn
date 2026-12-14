"""A replica, in Python, of tools/audit-render-output.js's two main checks (element counts and id preservation), run
on the release's pages and on a copy of the live site's pages, so the two can be compared issue for issue. Its control:
on the release, the replica must give the same issues as the tool itself (read from <out dir>/rel/<chapter>.json).
Read-only; writes <out dir>/repl.json.
usage: python3 -I audit-replica.py <book dir in an efni tree> <live copy's book root, holding chapters/> <out dir>"""
import json,re,os,glob,collections,sys
R,L,S=(os.path.abspath(a) for a in sys.argv[1:4]) if __name__=='__main__' else (None,None,None)
chs=[str(i) for i in range(22)]+['appendices']
def srcdir(c): return c if c=='appendices' else 'ch%02d'%int(c)
def pubdir(c): return c if c=='appendices' else '%02d'%int(c)
def load(root,c):
    d=os.path.join(root,'chapters',pubdir(c)); return {os.path.basename(f):open(f,encoding='utf-8').read() for f in sorted(glob.glob(d+'/*.html'))}
SC={'figures':r'<figure\s','tables':r'<table\s','equations':r'<equation\s','examples':r'<example\s','exercises':r'<exercise\s','notes':r'<note\s','sections':r'<section\s','glossaryTerms':r'<definition\s'}
OC={'figures':r'<figure[\s>]','tables':r'<table[\s>]','equations':r'class="equation[\s"]','examples':r'class="example[\s"]','exercises':r'class="exercise[\s"]','notes':r'class="note[\s]','sections':r'<section[\s>]','glossaryTerms':r'<dt[\s>]'}
IDP=re.compile(r'\bid="([^"]+)"',re.A)
def jsround(x): 
    import math; return math.floor(x+0.5)
def audit(pages,cnx,mod):
    html=None;fn=None
    for f,h in pages.items():
        if f'data-module-id="{mod}"' in h: html=h;fn=f;break
    if html is None: return None,None,None
    iss=[]
    sc={k:len(re.findall(p,cnx)) for k,p in SC.items()}; oc={k:len(re.findall(p,html)) for k,p in OC.items()}
    for t,n in sc.items():
        if t=='sections': continue
        o=oc[t]
        if t in('exercises','glossaryTerms'):
            if n>1 and o==0: iss.append(('element-count','warning',f'{t}: 0/{n} in output (may be in excluded sections: summary, exercises, key-equations)'))
        elif n>0 and o==0: iss.append(('element-count','error',f'All {n} {t} missing from output'))
        elif o<n*0.5 and n>2: iss.append(('element-count','warning',f'{t}: {o}/{n} ({jsround(o/n*100)}% preserved)'))
    oids=set(IDP.findall(html)); miss=[]; seen=set()
    for i in IDP.findall(cnx):
        if i in seen: continue
        seen.add(i)
        if (i.startswith('fs-') or i.startswith('CNX_') or re.match(r'(fig|table|example|exercise|note|eq)-',i)) and i not in oids: miss.append(i)
    if miss: iss.append(('id-preservation','error',f'{len(miss)} ID(s) missing from output'))
    return fn,iss,miss
if __name__=='__main__':
    out={}
    for name,root in(('rel',R+'/05-publication/mt-preview'),('live',L)):
        out[name]={}
        for c in chs:
            pages=load(root,c); allids=set()
            for h in pages.values(): allids|=set(IDP.findall(h))
            for f in sorted(glob.glob(f'{R}/01-source/{srcdir(c)}/*.cnxml')):
                m=os.path.basename(f)[:-6]; cnx=open(f,encoding='utf-8').read()
                fn,iss,miss=audit(pages,cnx,m)
                out[name][c+'/'+m]={'file':fn,'issues':iss,'missing':miss,'nowhere':[i for i in (miss or []) if i not in allids]}
    json.dump(out,open(S+'/repl.json','w'),ensure_ascii=False,indent=1)
    # control: replica vs tool on release
    tool=collections.Counter(); kinds=collections.Counter(); other=[]
    for c in chs:
        for r in json.load(open(f'{S}/rel/{c}.json')):
            for i in r['issues']:
                kinds[(i['check'],i['severity'])]+=1
                if i['check'] in('element-count','id-preservation'): tool[(c,r['moduleId'],i['check'],i['severity'],i['message'])]+=1
                else: other.append((c,r['moduleId'],i['message'],[d.get('src') for d in i.get('details',[]) if isinstance(d,dict)]))
    rep=collections.Counter()
    for k,v in out['rel'].items():
        c,m=k.split('/')
        for i in v['issues'] or []: rep[(c,m)+tuple(i)]+=1
    print('tool kinds',dict(kinds),sum(kinds.values()))
    print('replica equals tool on release:',rep==tool,len(rep),len(tool), list((rep-tool).items())[:5], list((tool-rep).items())[:5])
    print('other',other)
    for n in('rel','live'):
        iss=collections.Counter(); msg=collections.Counter(); nomod=[]
        mi=nw=0
        for k,v in out[n].items():
            if v['issues'] is None: nomod.append(k); continue
            for i in v['issues']: iss[i[:2]]+=1; msg[re.sub(r'\d+','N',i[2])]+=1
            mi+=len(v['missing']); nw+=len(v['nowhere'])
        print(n,dict(iss),sum(iss.values()),'missing ids',mi,'nowhere in chapter',nw,'nomod',nomod)
        for a,b in msg.most_common(): print('   ',b,a)
