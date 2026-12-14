"""Scan every pre-render page at the pinned commit (read from git, never the working tree).

For every <img>, record its attributes and its ancestor chain, as html.parser sees it.
Output: pages.json (one record per <img>), figures.json (every HTML <figure> open tag).
"""
import json
import subprocess
import sys
from html.parser import HTMLParser

WT = '/home/siggi/.cache/namsbokasafn-audit/2026-12-10-b1b3/wt-release'
COMMIT = '91dec3c0c'
ROOT = 'books/efnafraedi-2e/05-publication/mt-preview/chapters/'
OUT = sys.argv[1]

VOID = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
        'param', 'source', 'track', 'wbr'}


def git(*args):
    return subprocess.run(['git', '-C', WT, *args], check=True, capture_output=True).stdout


class Scanner(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.imgs = []
        self.figures = []
        self.article = None
        self.unmatched_end = 0

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == 'article' and self.article is None:
            self.article = a
        if tag == 'figure':
            self.figures.append({'attrs': a, 'line': self.getpos()[0],
                                 'chain': [(t, x.get('id'), x.get('class')) for t, x in self.stack]})
        if tag == 'img':
            chain = [(t, x.get('id'), x.get('class')) for t, x in self.stack]
            self.imgs.append({'attrs': a, 'line': self.getpos()[0], 'chain': chain,
                              'in_figure': any(t == 'figure' for t, _, _ in chain)})
            return
        if tag in VOID:
            return
        self.stack.append((tag, a))

    def handle_startendtag(self, tag, attrs):
        if tag == 'img':
            # treat as a start tag (void)
            self.handle_starttag(tag, attrs)
            return
        if tag == 'figure':
            self.figures.append({'attrs': dict(attrs), 'line': self.getpos()[0], 'selfclosing': True,
                                 'chain': [(t, x.get('id'), x.get('class')) for t, x in self.stack]})

    def handle_endtag(self, tag):
        if tag in VOID:
            return
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i][0] == tag:
                del self.stack[i:]
                return
        self.unmatched_end += 1


def main():
    names = git('ls-tree', '-r', '--name-only', COMMIT, '--', ROOT).decode().splitlines()
    pages = sorted(n for n in names if n.endswith('.html'))
    records = []
    figs = []
    stats = []
    for p in pages:
        html = git('show', f'{COMMIT}:{p}').decode('utf-8')
        s = Scanner()
        s.feed(html)
        s.close()
        rel = p[len(ROOT):]
        for im in s.imgs:
            im['page'] = rel
            im['article'] = s.article
            records.append(im)
        for f in s.figures:
            f['page'] = rel
            figs.append(f)
        stats.append({'page': rel, 'imgs': len(s.imgs), 'unclosed_at_end': [t for t, _ in s.stack],
                      'unmatched_end': s.unmatched_end, 'article': s.article})
    json.dump({'pages': len(pages), 'records': records, 'figures': figs, 'stats': stats},
              open(OUT, 'w'), ensure_ascii=False, indent=1)
    print('pages', len(pages), 'imgs', len(records),
          'outside figure', sum(1 for r in records if not r['in_figure']))


main()
