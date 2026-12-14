"""Every <a> on a book's chapter pages whose href points to a place on a page (a fragment), and whether that place
exists: an element with that id on the target page. A same-page link (#id) targets its own page; a book route
(/<book>/kafli/<NN>/<slug>#id) targets chapters/<NN>/<slug>.html, and an appendix route (/<book>/vidauki/<letter>#id)
targets chapters/appendices/appendices-<n>-*.html, where A is 1. Read-only.
usage: python3 -I link-targets.py <book root holding chapters/> <book slug> <out json>
Exit 0 only if every such link finds its target and at least one link was examined."""
import re, glob, os, sys, json, collections
root, book, out = sys.argv[1], sys.argv[2], sys.argv[3]
A = re.compile(r'<a\b[^>]*?\shref="([^"]*#[^"]*)"', re.S)
ID = re.compile(r'\bid="([^"]+)"')
pages = {os.path.relpath(f, root): open(f, encoding='utf-8').read() for f in sorted(glob.glob(root + '/chapters/*/*.html'))}
ids = {p: set(ID.findall(h)) for p, h in pages.items()}
kinds = collections.Counter(); missing = []; unresolved = []
for p, h in pages.items():
    for href in A.findall(h):
        path, _, frag = href.partition('#')
        if not path:
            target = p; kinds['same-page'] += 1
        else:
            m = re.fullmatch(r'/' + re.escape(book) + r'/kafli/([^/]+)/([^/]+)', path)
            v = re.fullmatch(r'/' + re.escape(book) + r'/vidauki/([A-Z])', path)
            if m:
                target = f'chapters/{m.group(1)}/{m.group(2)}.html'; kinds['book-route'] += 1
            elif v:
                hits = [q for q in pages if re.fullmatch(r'chapters/appendices/appendices-' + str(ord(v.group(1)) - 64) + r'-[^/]+\.html', q)]
                kinds['appendix-route'] += 1
                if len(hits) != 1: missing.append((p, href, f'{len(hits)} appendix pages match')); continue
                target = hits[0]
            else:
                unresolved.append((p, href)); kinds['other'] += 1; continue
        if target not in ids: missing.append((p, href, 'no such page'))
        elif frag not in ids[target]: missing.append((p, href, 'no such id'))
n = sum(kinds.values())
res = {'pages': len(pages), 'links': n, 'kinds': dict(kinds), 'missingTarget': missing, 'unresolved': unresolved}
json.dump(res, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('pages', len(pages), 'links with a fragment', n, dict(kinds), 'target missing', len(missing), 'unresolved', len(unresolved))
for x in missing[:10]: print('  missing', x)
sys.exit(0 if n and not missing and not unresolved else 1)
