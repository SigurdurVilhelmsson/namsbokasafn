"""For each embedded <image> draw in a pdftocairo/composer SVG, its effective resolution (ppi = 72 / scale, where
1 user unit = 1 pt): walk every <use> that references an <image>, compose the transforms of its ancestors, and for a
<use> inside a <mask> or <pattern>, the transform of each element that references that mask/pattern.
Writes <out>/<name>.draws.json and, with --hide-below N, <out>/<name>.lt<N>.svg: the original bytes with
visibility="hidden" inserted into exactly the <use> elements whose every draw is below N ppi (a <use> drawn both
below and at/above N is reported as MIXED and left visible).
usage: python3 -I ppi_walk.py <svg> <out> [--hide-below N]"""
import json, math, os, re, sys
import xml.etree.ElementTree as ET

SVG = '{http://www.w3.org/2000/svg}'
XL = '{http://www.w3.org/1999/xlink}href'


def parse_tf(s):
    m = [1, 0, 0, 1, 0, 0]
    for name, args in re.findall(r'(\w+)\s*\(([^)]*)\)', s or ''):
        v = [float(x) for x in re.split(r'[\s,]+', args.strip()) if x]
        if name == 'matrix': t = v
        elif name == 'translate': t = [1, 0, 0, 1, v[0], v[1] if len(v) > 1 else 0]
        elif name == 'scale': t = [v[0], 0, 0, v[1] if len(v) > 1 else v[0], 0, 0]
        elif name == 'rotate':
            a = math.radians(v[0]); c, s_ = math.cos(a), math.sin(a)
            t = [c, s_, -s_, c, 0, 0]
            if len(v) == 3: t = mul(mul([1, 0, 0, 1, v[1], v[2]], t), [1, 0, 0, 1, -v[1], -v[2]])
        else: raise ValueError('transform ' + name)
        m = mul(m, t)
    return m


def mul(a, b):
    return [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
            a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]]


def main():
    src, out = sys.argv[1], sys.argv[2]
    hide = float(sys.argv[sys.argv.index('--hide-below') + 1]) if '--hide-below' in sys.argv else None
    name = os.path.basename(src)[:-4]
    raw = open(src, encoding='utf-8').read()
    root = ET.fromstring(raw)
    parent = {c: p for p in root.iter() for c in p}
    byid = {e.get('id'): e for e in root.iter() if e.get('id')}
    images = {i: e for i, e in byid.items() if e.tag == SVG + 'image'}
    uses = [e for e in root.iter() if e.tag == SVG + 'use']  # document order, matches <use occurrences in raw
    refs = {}  # mask/pattern id -> elements that reference it
    for e in root.iter():
        for attr in ('mask', 'fill', 'stroke'):
            m = re.match(r'url\(#([^)]+)\)', e.get(attr) or '')
            if m: refs.setdefault(m.group(1), []).append(e)

    def own_tf(e):
        t = parse_tf(e.get('transform'))
        if e.tag == SVG + 'pattern': t = mul(parse_tf(e.get('patternTransform')), t)
        return t

    def ctms(e, depth=0):
        """All CTMs (image px -> pt) with which element e draws, through masks/patterns that contain it."""
        if depth > 20: raise RuntimeError('reference loop')
        chain, node = [], e
        while node is not None and node.tag not in (SVG + 'mask', SVG + 'pattern', SVG + 'svg'):
            chain.append(node); node = parent.get(node)
        local = [1, 0, 0, 1, 0, 0]
        for n in reversed(chain): local = mul(local, parse_tf(n.get('transform')))
        if node is None or node.tag == SVG + 'svg':
            return [local]
        cont_id = node.get('id'); res = []
        base = parse_tf(node.get('patternTransform')) if node.tag == SVG + 'pattern' else [1, 0, 0, 1, 0, 0]
        for r in refs.get(cont_id, []):
            for c in ctms(r, depth + 1):
                res.append(mul(mul(c, base), local))
        return res

    draws, hidden_idx, mixed = [], [], []
    for idx, u in enumerate(uses):
        href = (u.get(XL) or u.get('href') or '')[1:]
        if href not in images: continue
        img = images[href]
        w, h = float(img.get('width')), float(img.get('height'))
        cs = ctms(u)
        ppis = []
        for c in cs:
            sx, sy = math.hypot(c[0], c[1]), math.hypot(c[2], c[3])
            ppis.append(round(72 / max(sx, sy), 2))
        in_mask = any(a.tag == SVG + 'mask' for a in _ancestors(u, parent))
        draws.append({'use': idx, 'image': href, 'px': [w, h], 'in_mask': in_mask, 'ppi': ppis})
        if hide is not None and ppis:
            if all(p < hide for p in ppis): hidden_idx.append(idx)
            elif any(p < hide for p in ppis): mixed.append(idx)
    os.makedirs(out, exist_ok=True)
    json.dump({'name': name, 'draws': draws, 'hide_below': hide, 'hidden_uses': hidden_idx, 'mixed_uses': mixed},
              open(os.path.join(out, name + '.draws.json'), 'w'), indent=1)
    if hide is not None:
        pos = [m.start() for m in re.finditer(r'<use\b', raw)]
        assert len(pos) == len(uses), ('use count mismatch', len(pos), len(uses))
        s = raw
        for idx in sorted(hidden_idx, reverse=True):
            p = pos[idx] + len('<use')
            s = s[:p] + ' visibility="hidden"' + s[p:]
        open(os.path.join(out, f'{name}.lt{int(hide)}.svg'), 'w', encoding='utf-8').write(s)
    lo = [d for d in draws if d['ppi'] and min(d['ppi']) < (hide or 100)]
    print(json.dumps({'name': name, 'draws': len(draws), 'ndraw_ctms': sum(len(d['ppi']) for d in draws),
                      'no_ctm': sum(1 for d in draws if not d['ppi']), 'low': len(lo), 'hidden': len(hidden_idx),
                      'mixed': len(mixed), 'ppi_min': min((min(d['ppi']) for d in draws if d['ppi']), default=None),
                      'ppi_max': max((max(d['ppi']) for d in draws if d['ppi']), default=None)}))


def _ancestors(e, parent):
    n = parent.get(e)
    while n is not None:
        yield n; n = parent.get(n)


main()
