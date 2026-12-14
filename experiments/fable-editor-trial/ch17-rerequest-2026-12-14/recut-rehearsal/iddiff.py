import sys, subprocess, re
from html.parser import HTMLParser
VOID={'br','hr','img','meta','link','input','source','col','wbr','area','base','embed','track'}
class P(HTMLParser):
    def __init__(s): super().__init__(); s.stack=[]; s.text={}; s.order=[]
    def handle_starttag(s,t,a):
        if t in VOID: return
        i=dict(a).get('id'); s.stack.append(i)
        if i and i not in s.text: s.text[i]=[]; s.order.append(i)
    def handle_endtag(s,t):
        if t not in VOID and s.stack: s.stack.pop()
    def handle_data(s,d):
        for i in s.stack:
            if i: s.text[i].append(d)
def ids(html):
    p=P(); p.feed(html); return {k:re.sub(r'\s+',' ',''.join(v)).strip() for k,v in p.text.items()}, p
root=sys.argv[1]
for f in sys.argv[2:]:
    old=subprocess.run(['git','-C',root,'show','HEAD:'+f],capture_output=True,text=True).stdout
    new=open(root+'/'+f,encoding='utf-8').read()
    a,_=ids(old); b,pb=ids(new)
    ch=[k for k in b if k in a and a[k]!=b[k]]
    # report innermost changed ids only (an id whose changed child explains it is dropped)
    inner=[k for k in ch if not any(k2!=k and b[k2] and b[k2] in b[k] and a.get(k2)!=b[k2] for k2 in ch if len(b[k2])<len(b[k]))]
    print(f.split('/')[-1], 'ids changed:', len(ch), 'innermost:', inner, '| added', sorted(set(b)-set(a)), '| removed', sorted(set(a)-set(b)))
