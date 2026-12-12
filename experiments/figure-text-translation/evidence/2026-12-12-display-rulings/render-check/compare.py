"""Compare the rendered tree with <base> by value and hold it against prediction.json.
usage: python3 compare.py <repo> <base-commit> prediction.json"""
import json,re,subprocess,sys,difflib,collections
from pathlib import Path
R,BASE=Path(sys.argv[1]),sys.argv[2]; P=json.load(open(sys.argv[3])); T='books/efnafraedi-2e/05-publication/mt-preview/'
g=lambda *a: subprocess.run(['git','-C',str(R),*a],capture_output=True,check=True).stdout
old={f[len(T):] for f in g('ls-tree','-r','--name-only','-z',BASE,T).decode().split('\0') if f}
new={str(p.relative_to(R/T)) for p in (R/T).rglob('*') if p.is_file()}
print('files added',sorted(new-old)[:10],len(new-old),'| removed',sorted(old-new)[:10],len(old-new))
chg=[f[len(T):] for f in g('diff','--name-only','-z',BASE,'--',T).decode().split('\0') if f]
print('changed files',collections.Counter(Path(f).suffix for f in chg))
pred={(c['page'],c['img']):c for c in P['changes']}; either={(c['page'],c['img']):c for c in P['either']}
seen=set(); other=[]; kinds=collections.Counter(); text=[]
tok=re.compile(r'<(?:[^>"\']|"[^"]*"|\'[^\']*\')*>|[^<]+')
for f in chg:
    if not f.endswith('.html'): continue
    a=tok.findall(g('show',f'{BASE}:{T}{f}').decode()); b=tok.findall((R/T/f).read_text(encoding='utf-8'))
    for op,i1,i2,j1,j2 in difflib.SequenceMatcher(None,a,b,autojunk=False).get_opcodes():
        if op=='equal': continue
        x,y=a[i1:i2],b[j1:j2]; m=re.search(r'/([^/"]+_IS\.svg)"',x[0]) if len(x)==len(y)==1 and x[0].startswith('<img') else None
        if m and y[0].startswith('<img'):
            k=(f,m.group(1)); H=lambda t:[int(v) for v in re.search(r' width="(\d+)" height="(\d+)"',t).groups()]
            strip=lambda t:re.sub(r' width="\d+" height="\d+"','',t); full=lambda t:[int(v) for v in re.search(r' width="(\d+)" height="(\d+)"',t).groups()]
            if k in pred and pred[k]['new']=='RETIRED': kinds['retired img']+=1; seen.add(k); text.append((f,x[0][:60]+' … '+x[0][-70:],y[0][:60]+' … '+y[0][-70:])); continue
            if strip(x[0])==strip(y[0]) and ((k in pred and H(y[0])==pred[k]['new']) or (k in either and H(y[0])==either[k]['scaled'])): kinds['img height as predicted']+=1; seen.add(k); continue
        kinds['OTHER']+=1; other.append((f,' '.join(x)[:300],' '.join(y)[:300]))
print(dict(kinds)); print('predicted but unchanged:',[k for k in pred if k not in seen]); print('of the',len(either),'either-way tags, moved:',[k for k in either if k in seen])
for o in other: print('OTHER',o)
for t in text: print('RETIRED',t)
M=R/'books/efnafraedi-2e/media'; bad=[]; n=0
for p in (R/T).rglob('*_IS.svg'):
    if (M/p.name).exists(): n+=1; bad+=[] if (M/p.name).read_bytes()==p.read_bytes() else [p.name]
print('published translated pictures equal to media/:',n-len(bad),'of',n,bad[:5])
raw=sum((R/T/f).read_text(encoding='utf-8').count('[[') for f in new if f.endswith('.html')); rawo=sum(g('show',f'{BASE}:{T}{f}').decode().count('[[') for f in chg if f.endswith('.html')); print('raw [[ in new pages',raw,'| in the changed pages before',rawo)
svg={Path(f).name for f in chg if f.endswith('.svg')}; print('changed published svg',len(svg))
json.dump(sorted(svg),open('svg-changed.json','w'))
