"""Every <img> on the release's mt-preview pages: does its file exist, does it carry width and height,
and which published image files does no page name? Usage: python3 -I image-refs.py <05-publication/mt-preview>"""
import sys, os, json
from html.parser import HTMLParser
from urllib.parse import unquote
root = sys.argv[1]
class P(HTMLParser):
    def __init__(self):
        super().__init__(); self.imgs = []
    def handle_starttag(self, tag, attrs):
        if tag == 'img': self.imgs.append(dict(attrs))
pages, refs, missing, nowh, named = 0, 0, [], 0, set()
for dp, dn, fn in os.walk(os.path.join(root, 'chapters')):
    for f in sorted(fn):
        if not f.endswith('.html'): continue
        pages += 1
        p = P(); p.feed(open(os.path.join(dp, f), encoding='utf-8').read())
        for a in p.imgs:
            refs += 1
            src = a.get('src', '')
            if not ('width' in a and 'height' in a): nowh += 1
            prefix = '/content/efnafraedi-2e/'
            if src.startswith(prefix):
                t = os.path.normpath(os.path.join(root, unquote(src[len(prefix):])))
            elif src.startswith(('http:', 'https:', 'data:', '/')):
                missing.append((f, src, 'unexpected form')); continue
            else:
                t = os.path.normpath(os.path.join(dp, unquote(src)))
            named.add(t)
            if not os.path.isfile(t): missing.append((os.path.relpath(os.path.join(dp, f), root), src))
media = set()
for dp, dn, fn in os.walk(os.path.join(root, 'chapters')):
    if os.sep + 'images' in dp:
        for f in fn: media.add(os.path.normpath(os.path.join(dp, f)))
unnamed = sorted(os.path.relpath(m, root) for m in media - named)
out = {'pages': pages, 'img': refs, 'missing': missing, 'without_width_height': nowh,
       'published_images': len(media), 'unnamed_images': unnamed}
print(json.dumps(out, ensure_ascii=False, indent=1))
