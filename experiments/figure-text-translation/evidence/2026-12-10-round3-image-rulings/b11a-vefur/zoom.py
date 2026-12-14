"""B11a-zoom: how many span.scaled-down drawings lose tap-to-zoom under the cap. Computed, not rendered.

vefur's figureViewer.ts opens the lightbox only for an image whose rendered size is over 100 px both ways
(`img.width > 100 && img.height > 100`, CSS px).
- Widths: measured, from analysis.json beside this script (V0 = as built before the cap, V1 = the cap as ruled,
  V2 = the cap with the table-cell exemption; the tip's own build equals V2 in all 420 light rows).
- Heights: each rendered width times the image's height/width attributes in the release's HTML. vefur keeps
  the aspect ratio: Tailwind's preflight, which app.css imports, sets `img { height: auto }`.

usage: python3 -I zoom.py   (reads only committed files; prints the counts, then each drawing that loses it)
"""
import json
import os
from collections import Counter, defaultdict
from html.parser import HTMLParser

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, *[os.pardir] * 5))
PAGES = os.path.join(REPO, 'books/efnafraedi-2e/05-publication/mt-preview/chapters')
VOID = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'}


class SpanImages(HTMLParser):
    """Width and height attributes of every img inside an open span.scaled-down, keyed by file name."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.attrs = defaultdict(set)

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == 'img':
            if any(t == 'span' and 'scaled-down' in c for t, c in self.stack):
                self.attrs[os.path.basename(a['src'])].add((int(a['width']), int(a['height'])))
            return
        if tag not in VOID:
            self.stack.append((tag, set((a.get('class') or '').split())))

    def handle_endtag(self, tag):
        if tag in VOID:
            return
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i][0] == tag:
                del self.stack[i:]
                return


rows = json.load(open(os.path.join(HERE, 'analysis.json'), encoding='utf-8'))
size = {}
for page in sorted({r['page'] for r in rows}):
    p = SpanImages()
    p.feed(open(os.path.join(PAGES, page + '.html'), encoding='utf-8').read())
    for name, pairs in p.attrs.items():
        assert len(pairs) == 1, (page, name, pairs)  # one size per file on a page, so a name is a key
        size[(page, name)] = next(iter(pairs))

missing = [r for r in rows if (r['page'], r['src']) not in size]
wrong = [r for r in rows if (r['page'], r['src']) in size and size[(r['page'], r['src'])][0] != r['widthAttr']]
print(f'rows {len(rows)}; not found in the release HTML {len(missing)}; width attribute differs {len(wrong)}')


def zoomable(width, page, name):
    aw, ah = size[(page, name)]
    return width > 100 and width * ah / aw > 100


count = defaultdict(Counter)
lost = defaultdict(list)
for r in rows:
    vp, page, name = r['vp'], r['page'], r['src']
    before, ruled, tip = (zoomable(r[v], page, name) for v in ('V0', 'V1', 'V2'))
    count[vp]['before'] += before
    count[vp]['tip (V2)'] += tip
    count[vp]['without the exemption (V1)'] += ruled
    if before and not tip:
        aw, ah = size[(page, name)]
        lost[vp].append(f'{name} on {page}: {r["V0"]} -> {r["V2"]} px wide, {r["V2"] * ah / aw:.1f} px high')
print('zoomable span drawings per viewport (lost = zoomable before, not at the tip):')
for vp in sorted(count, reverse=True):
    c = count[vp]
    print(f'  {vp} px: before {c["before"]}, tip {c["tip (V2)"]} (lost {len(lost[vp])}), '
          f'without the exemption {c["without the exemption (V1)"]}')
for vp in sorted(lost, reverse=True):
    print(f'lost at {vp} px:')
    for line in lost[vp]:
        print('  ' + line)

# The browser reads img.width and img.height as whole pixels (it snaps the drawn box), while the counts above compare
# unrounded sizes. A size strictly between 100 and 101 px is over the test here and may read 100, so not over it, in a
# browser: such a row could go either way. (A size of 100 or less never reads over 100.) The heights also come from
# the attributes' ratio, and the image's own ratio can differ from it by a fraction of a pixel.
near = defaultdict(list)
for r in rows:
    vp, page, name = r['vp'], r['page'], r['src']
    aw, ah = size[(page, name)]
    for arm in ('V0', 'V1', 'V2'):
        w, h = r[arm], r[arm] * ah / aw
        if 100 < w < 101 or 100 < h < 101:
            near[vp].append(f'{arm}: {name} on {page}: {w} x {h:.2f} px')
print('within a pixel above the test (over it here; a browser comparing whole pixels may read 100):')
for vp in sorted(near, reverse=True):
    for line in near[vp]:
        print(f'  {vp} px, {line}')
if not near:
    print('  none')
