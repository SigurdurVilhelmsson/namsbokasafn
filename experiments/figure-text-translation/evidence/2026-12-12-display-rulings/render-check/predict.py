"""Predict, from the OLD pages and the NEW media only (the renderer is not imported), every <img> tag the re-render changes.
usage: python3 predict.py <repo> <base-commit> > prediction.json"""
import json,re,subprocess,sys
from pathlib import Path
R,BASE=Path(sys.argv[1]),sys.argv[2]; T='books/efnafraedi-2e/05-publication/mt-preview/'
files=subprocess.run(['git','-C',R,'ls-tree','-r','--name-only','-z',BASE,T],capture_output=True,check=True).stdout.decode().split('\0')
U={'pt':4/3,'px':1,'':1}
def size(name,base=False):
    """The drawing's unrounded size in px, as it is now or (base=True) as it was at the base commit."""
    p=R/'books/efnafraedi-2e/media'/name
    if not base and not p.exists(): return None
    t=subprocess.run(['git','-C',R,'show',f'{BASE}:books/efnafraedi-2e/media/{name}'],capture_output=True,check=True).stdout.decode() if base else p.read_text(encoding='utf-8')
    tag=re.search(r'<svg\b(?:[^>"\']|"[^"]*"|\'[^\']*\')*>',t).group(0)
    v=[]
    for a in('width','height'):
        m=re.search(r'\s'+a+r'\s*=\s*["\']([\d.]+)(\w*)["\']',tag); v.append(float(m.group(1))*U[m.group(2)])
    return v
rnd=lambda x:int(x+0.5); out=[];amb=[];n=0
for f in files:
    if not f.endswith('.html'): continue
    t=subprocess.run(['git','-C',R,'show',f'{BASE}:{f}'],capture_output=True,check=True).stdout.decode()
    for m in re.finditer(r'<img src="[^"]*/([^"/]+_IS\.svg)"[^>]*?(?: width="(\d+)" height="(\d+)")',t):
        n+=1; s=size(m.group(1))
        if not s: out.append({'page':f[len(T):],'img':m.group(1),'old':[int(m.group(2)),int(m.group(3))],'new':'RETIRED'}); continue
        W,H=int(m.group(2)),int(m.group(3)); own=[rnd(s[0]),rnd(s[1])]; scaled=[W,rnd(W*s[1]/s[0]+1e-9)]
        if [W,H] in (own,scaled) and own==scaled: continue
        b=size(m.group(1),True)
        if [rnd(v) for v in b]==[W,H]!=own and b!=s: out.append({'page':f[len(T):],'img':m.group(1),'old':[W,H],'new':own,'why':'the drawing itself has another size'}); continue
        if W==own[0] and own[1]!=scaled[1]: amb.append({'page':f[len(T):],'img':m.group(1),'old':[W,H],'own':own,'scaled':scaled}); continue
        if scaled[1]!=H: out.append({'page':f[len(T):],'img':m.group(1),'old':[W,H],'new':scaled,'own':own})
json.dump({'tags_read':n,'changes':out,'either':amb},sys.stdout,indent=1); print()
