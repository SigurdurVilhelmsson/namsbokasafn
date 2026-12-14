# Every translated copy (_IS) a mt-preview page references must be byte-equal to its media/ copy, and no page may
# reference B12's two retired copies. Written on 2026-12-12 to save an inline check of 2026-12-11 as a file, with
# the same logic; the 2026-12-11 output was not kept.
# Usage: python3 -I copies_equal.py <efni checkout>
import sys, os, hashlib, re
from html.parser import HTMLParser
from urllib.parse import unquote
w = sys.argv[1]; root = os.path.join(w, 'books/efnafraedi-2e/05-publication/mt-preview'); media = os.path.join(w, 'books/efnafraedi-2e/media')
class P(HTMLParser):
    def __init__(self): super().__init__(); self.s = []
    def handle_starttag(self, t, a):
        if t == 'img': self.s.append(dict(a).get('src', ''))
refs = set()
for dp, dn, fn in os.walk(os.path.join(root, 'chapters')):
    for f in fn:
        if f.endswith('.html'):
            p = P(); p.feed(open(os.path.join(dp, f), encoding='utf-8').read()); refs.update(p.s)
tr = sorted(r for r in refs if os.path.splitext(unquote(r).rsplit('/', 1)[-1])[0].endswith('_IS'))
h = lambda p: hashlib.sha256(open(p, 'rb').read()).hexdigest()
eq = diff = nomedia = 0; bad = []
for r in tr:
    pub = os.path.join(root, unquote(r[len('/content/efnafraedi-2e/'):])); m = os.path.join(media, unquote(r).rsplit('/', 1)[-1])
    if not os.path.isfile(m): nomedia += 1; bad.append(('no media', r)); continue
    if h(pub) == h(m): eq += 1
    else: diff += 1; bad.append(('differs', r))
retired = [r for r in refs if re.search(r'(CuCN2-_img|Oxistatra)_IS', r)]
print({'translated_copies_referenced': len(tr), 'equal_media': eq, 'differ': diff, 'no_media_source': nomedia, 'refs_to_B12_IS': len(retired)}); print(bad[:5])
