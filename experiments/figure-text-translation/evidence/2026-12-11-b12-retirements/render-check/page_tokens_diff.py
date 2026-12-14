"""Compare two HTML files token by token (html.parser: start tags with their attributes in order, end tags, text,
comments). Prints every differing token pair and a summary. Usage: python3 -I page_tokens_diff.py <old> <new>
Exit 0 always; the caller judges the printed differences."""
import sys, difflib, json
from html.parser import HTMLParser
class T(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=False); self.t = []
    def handle_starttag(self, tag, attrs): self.t.append(('start', tag, tuple(attrs)))
    def handle_startendtag(self, tag, attrs): self.t.append(('startend', tag, tuple(attrs)))
    def handle_endtag(self, tag): self.t.append(('end', tag))
    def handle_data(self, d): self.t.append(('data', d))
    def handle_entityref(self, n): self.t.append(('ent', n))
    def handle_charref(self, n): self.t.append(('char', n))
    def handle_comment(self, d): self.t.append(('comment', d))
    def handle_decl(self, d): self.t.append(('decl', d))
def toks(p):
    x = T(); x.feed(open(p, encoding='utf-8').read()); x.close(); return x.t
a, b = toks(sys.argv[1]), toks(sys.argv[2])
sm = difflib.SequenceMatcher(a=a, b=b, autojunk=False)
diffs = [op for op in sm.get_opcodes() if op[0] != 'equal']
print(json.dumps({'old_tokens': len(a), 'new_tokens': len(b), 'differing_runs': len(diffs)}))
for op, i1, i2, j1, j2 in diffs:
    print('---', op); [print('  -', a[i]) for i in range(i1, i2)]; [print('  +', b[j]) for j in range(j1, j2)]
