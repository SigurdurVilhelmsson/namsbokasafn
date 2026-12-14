"""Index every <media> in 03-translated/mt-preview CNXML (read from the working tree, which equals
the pinned commit for these files). Parsed with xml.dom.minidom.

Output: cnxml.json with one record per <media>, plus every element id -> (module, tag), and
every <figure> id.
"""
import glob
import json
import os
import sys
from xml.dom import minidom

WT = '/home/siggi/.cache/namsbokasafn-audit/2026-12-10-b1b3/wt-release'
BASE = os.path.join(WT, 'books/efnafraedi-2e/03-translated/mt-preview')
OUT = sys.argv[1]


def local(node):
    return node.localName or node.nodeName


def ancestors(node):
    out = []
    p = node.parentNode
    while p is not None and p.nodeType == p.ELEMENT_NODE:
        out.append((local(p), p.getAttribute('id') or None, p.getAttribute('class') or None))
        p = p.parentNode
    return out  # nearest first


def main():
    media = []
    ids = {}
    figures = []
    files = sorted(glob.glob(os.path.join(BASE, '*', '*.cnxml')))
    for f in files:
        chap = os.path.basename(os.path.dirname(f))
        mod = os.path.splitext(os.path.basename(f))[0]
        dom = minidom.parse(f)
        order = 0
        for el in dom.getElementsByTagName('*'):
            eid = el.getAttribute('id')
            if eid:
                ids.setdefault(eid, []).append([chap, mod, local(el)])
            if local(el) == 'figure':
                figures.append({'chap': chap, 'module': mod, 'id': eid or None})
            if local(el) != 'media':
                continue
            order += 1
            anc = ancestors(el)
            imgs = []
            other_children = []
            for c in el.childNodes:
                if c.nodeType != c.ELEMENT_NODE:
                    continue
                if local(c) == 'image':
                    imgs.append({k: v for k, v in c.attributes.items()})
                else:
                    other_children.append(local(c))
            media.append({
                'chap': chap, 'module': mod, 'order': order,
                'id': el.getAttribute('id') or None,
                'attrs': {k: v for k, v in el.attributes.items() if k != 'alt'},
                'has_class': el.hasAttribute('class'),
                'class_raw': el.getAttribute('class') if el.hasAttribute('class') else None,
                'images': imgs, 'other_children': other_children,
                'ancestors': anc,
                'in_figure': any(t == 'figure' for t, _, _ in anc),
            })
    json.dump({'files': len(files), 'media': media, 'ids': ids, 'figures': figures},
              open(OUT, 'w'), ensure_ascii=False, indent=1)
    print('files', len(files), 'media', len(media),
          'outside figure', sum(1 for m in media if not m['in_figure']))


main()
