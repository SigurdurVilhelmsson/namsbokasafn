"""Decisions 2 and 3 of the chemistry sync rulings (2026-12-13): count, on the RENDERED pages of one
chapter, every place a reader sees the cell potential's index or the electrode words.

Usage: python3 -I census-rendered.py <05-publication/mt-preview/chapters/17 dir>  > census.json

Counts, keyed on the nearest ancestor element id (a page legitimately repeats words, so prose cannot
identify an element; the id can):
  - <sub> text equal to one of SUBS (outside <math>: an equation's own index is MathML, not a <sub>);
  - in ordinary text, every word containing 'bakskaut' or 'forskaut' (substring, so compounds such as
    'sinkforskautinu' count; a word-boundary match misses them).
Reads the rendered HTML only, never the segment files: 02-mt-fable and 02-mt-output hold some segment ids
twice, so a parse keyed on segment id keeps one copy and under-counts.
"""
import glob
import json
import os
import re
import sys
from collections import Counter
from html.parser import HTMLParser

SUBS = ('ker', 'cell', 'bakskaut', 'forskaut', 'skaut', 'katóða', 'anóða')
WORD = re.compile(r'(?i)[a-záéíóúýþæöð]*(?:bakskaut|forskaut)[a-záéíóúýþæöð]*')
VOID = {'br', 'hr', 'img', 'meta', 'link', 'input', 'source', 'col', 'wbr', 'area', 'base', 'embed', 'track'}


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.stack = []  # (tag, id)
        self.sub_text = None
        self.hits = []

    def nearest_id(self):
        for tag, eid in reversed(self.stack):
            if eid:
                return eid
        return None

    def in_math(self):
        return any(tag == 'math' for tag, _ in self.stack)

    def handle_starttag(self, tag, attrs):
        if tag in VOID:
            return
        self.stack.append((tag, dict(attrs).get('id')))
        if tag == 'sub' and not self.in_math():
            self.sub_text = ''

    def handle_endtag(self, tag):
        if tag == 'sub' and self.sub_text is not None:
            text = self.sub_text.strip()
            if text in SUBS:
                self.hits.append({'kind': 'sub', 'text': text, 'id': self.nearest_id()})
            self.sub_text = None
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i][0] == tag:
                del self.stack[i:]
                break

    def handle_data(self, data):
        if self.sub_text is not None:
            self.sub_text += data
            return
        if self.in_math():
            return
        for w in WORD.findall(data):
            self.hits.append({'kind': 'word', 'text': w, 'id': self.nearest_id()})


def main(chapter_dir):
    out = {'pages': {}, 'totals': {}}
    totals = Counter()
    for path in sorted(glob.glob(os.path.join(chapter_dir, '*.html'))):
        page = Page()
        with open(path, encoding='utf-8') as f:
            page.feed(f.read())
        if page.hits:
            out['pages'][os.path.basename(path)] = page.hits
        for h in page.hits:
            key = f"sub:{h['text']}" if h['kind'] == 'sub' else 'word:bakskaut/forskaut'
            totals[key] += 1
    out['totals'] = dict(sorted(totals.items()))
    json.dump(out, sys.stdout, ensure_ascii=False, indent=1)
    sys.stdout.write('\n')


if __name__ == '__main__':
    main(sys.argv[1])
