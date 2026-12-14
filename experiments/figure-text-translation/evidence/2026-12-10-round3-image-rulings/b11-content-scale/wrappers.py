"""Census of every <img> outside figures in the release pages: its wrapper, its width attribute, its CNXML class,
and what a 60% cap on span.scaled-down would change at four container widths (784/720 desktop, 318/254 phone)."""
import json, sys, glob, os, collections
from html.parser import HTMLParser
B, W = sys.argv[1:3]
pub = f'{W}/books/efnafraedi-2e/05-publication/mt-preview/chapters'
cn = json.load(open(f'{B}/b1b-span/cnxml-inline-media.json'))
by_src = collections.defaultdict(list)
for r in cn: by_src[r['src']].append(r)
VOID = {'img','br','hr','meta','link','input','source','wbr','col','area','base','embed','param','track'}
class P(HTMLParser):
    def __init__(s, page): super().__init__(); s.stack=[]; s.out=[]; s.page=page
    def handle_starttag(s, t, a):
        a=dict(a)
        if t=='img':
            cls=[ (x[0], x[1]) for x in s.stack ]
            s.out.append(dict(page=s.page, src=os.path.basename(a.get('src','')), w=a.get('width'), h=a.get('height'),
                ancestors=[f"{tg}.{c}" if c else tg for tg,c in cls]))
        elif t not in VOID: s.stack.append((t, a.get('class') or ''))
    def handle_endtag(s, t):
        for i in range(len(s.stack)-1, -1, -1):
            if s.stack[i][0]==t: del s.stack[i:]; break
rows=[]
for f in sorted(glob.glob(f'{pub}/*/*.html')):
    p=P(os.path.relpath(f,pub)); p.feed(open(f,encoding='utf-8').read()); rows+=p.out
def wrap(r):
    a=r['ancestors']
    if any(x.startswith('figure') for x in a): return 'figure'
    if any(x=='span.scaled-down' for x in a): return 'span.scaled-down'
    m=[x for x in a if 'media-inline' in x]
    return m[-1] if m else 'other:'+('/'.join(a[-2:]))
cnt=collections.Counter(); res=[]
for r in rows:
    wr=wrap(r)
    if wr=='figure': continue
    c=by_src.get(r['src'],[])
    cls=sorted({x['cls'] or '-' for x in c}) or ['?']
    tr=sorted({x['translated'] for x in c})
    r.update(wrap=wr, cnxml_cls='/'.join(cls), translated=tr[0] if len(tr)==1 else '?')
    cnt[(wr, r['cnxml_cls'], r['translated'])]+=1; res.append(r)
for k,v in sorted(cnt.items(), key=lambda kv:(-kv[1])): print(v, k)
cap={}
for C in (784,720,318,254):
    ch=[r for r in res if r['wrap']=='span.scaled-down' and r['w'] and min(int(r['w']),0.6*C) < min(int(r['w']),C)-0.5]
    cap[C]=collections.Counter((r['cnxml_cls'], r['translated']) for r in ch)
    print('container',C,': a 60% cap on span.scaled-down shrinks', len(ch), dict(cap[C]))
json.dump(res, open(f'{B}/b11/wrappers.json','w'), indent=1, ensure_ascii=False)
