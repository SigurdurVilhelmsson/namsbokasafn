"""CTM-aware raster census of an SVG. Walks the render tree from the root (defs skipped; <use>, mask=, fill=url(#pattern)
followed), records every embedded raster reached with its pixel size, mode and effective placement in ROOT user units,
and every <text> with its font-size in root units. Importable: analyse(path) -> dict."""
import re, math, base64, io, sys, json
import xml.etree.ElementTree as ET
from PIL import Image

XL = '{http://www.w3.org/1999/xlink}href'
NONRENDER = {'defs', 'mask', 'clipPath', 'pattern', 'symbol', 'linearGradient', 'radialGradient', 'filter', 'style', 'title', 'desc', 'metadata', 'font-face', 'marker'}

def tag(e): return e.tag.rsplit('}', 1)[-1]
def mul(m, n):
    a, b, c, d, e, f = m; A, B, C, D, E, F = n
    return (a*A + c*B, b*A + d*B, a*C + c*D, b*C + d*D, a*E + c*F + e, b*E + d*F + f)
I = (1, 0, 0, 1, 0, 0)
def parse_tf(s):
    m = I
    for name, args in re.findall(r'(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)', s or ''):
        v = [float(x) for x in re.findall(r'[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?', args)]
        if name == 'matrix': t = tuple(v[:6])
        elif name == 'translate': t = (1, 0, 0, 1, v[0], v[1] if len(v) > 1 else 0)
        elif name == 'scale': t = (v[0], 0, 0, v[1] if len(v) > 1 else v[0], 0, 0)
        elif name == 'rotate':
            r = math.radians(v[0]); co, si = math.cos(r), math.sin(r)
            t = (co, si, -si, co, 0, 0)
            if len(v) == 3: t = mul(mul((1, 0, 0, 1, v[1], v[2]), t), (1, 0, 0, 1, -v[1], -v[2]))
        elif name == 'skewX': t = (1, 0, math.tan(math.radians(v[0])), 1, 0, 0)
        else: t = (1, math.tan(math.radians(v[0])), 0, 1, 0, 0)
        m = mul(m, t)
    return m
def sx(m): return math.hypot(m[0], m[1])
def sy(m): return math.hypot(m[2], m[3])
def num(v, default=None):
    if v is None: return default
    mm = re.match(r'\s*([-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?)', v)
    return float(mm.group(1)) if mm else default
def style_prop(e, name):
    st = e.get('style') or ''
    mm = re.search(r'(?:^|;)\s*' + re.escape(name) + r'\s*:\s*([^;]+)', st)
    return mm.group(1).strip() if mm else e.get(name)
URL = re.compile(r'url\(\s*["\']?#([^)"\']+)["\']?\s*\)')

def analyse(path):
    tree = ET.parse(path); root = tree.getroot()
    ids = {e.get('id'): e for e in root.iter() if e.get('id')}
    vb = [float(x) for x in re.split(r'[\s,]+', (root.get('viewBox') or '').strip()) if x] or None
    raw_cache = {}
    def decode(e):
        k = id(e)
        if k in raw_cache: return raw_cache[k]
        href = e.get(XL) or e.get('href') or ''
        mm = re.match(r'data:image/([\w+.-]+);base64,(.*)', href, re.S)
        info = {'fmt': None}
        if mm:
            raw = base64.b64decode(re.sub(r'\s+', '', mm.group(2)))
            try:
                im = Image.open(io.BytesIO(raw)); im.load()
                info = {'fmt': im.format, 'mode': im.mode, 'px': im.size, 'bytes': len(raw)}
                if im.format == 'JPEG': info['qtables'] = {k2: list(v) for k2, v in (im.quantization or {}).items()}
                if im.mode == 'P': info['palette'] = len(im.getcolors(1 << 16) or [])
                # cheap content stats: distinct colours (capped) and alpha range
                small = im.convert('RGBA')
                cols = small.getcolors(1 << 18)
                info['distinct'] = len(cols) if cols else '>262144'
                a = small.getchannel('A').getextrema(); info['alpha'] = a
                g = small.convert('L').getextrema(); info['luma'] = g
            except Exception as ex:
                info = {'fmt': 'ERR', 'err': str(ex)[:80], 'bytes': len(raw)}
        else:
            info = {'fmt': 'external', 'href': href[:80]}
        raw_cache[k] = info
        return info
    hits = []   # (image element, ctm, context)
    texts = []
    seen_guard = set()
    def walk(e, ctm, ctx, depth=0):
        if depth > 60: return
        t = tag(e)
        if t in NONRENDER: return
        own = parse_tf(e.get('transform')) if t not in ('svg',) else I
        m = mul(ctm, own)
        # mask referenced by this element: contents in this element's user space
        mk = style_prop(e, 'mask')
        if mk:
            u = URL.search(mk)
            if u and u.group(1) in ids:
                me = ids[u.group(1)]
                key = (u.group(1), m)
                if key not in seen_guard:
                    seen_guard.add(key)
                    for ch in me: walk_any(ch, m, 'mask', depth + 1)
        for prop in ('fill', 'stroke'):
            pv = style_prop(e, prop)
            if pv:
                u = URL.search(pv)
                if u and u.group(1) in ids and tag(ids[u.group(1)]) == 'pattern':
                    pe = ids[u.group(1)]
                    pm = mul(m, parse_tf(pe.get('patternTransform')))
                    for ch in pe: walk_any(ch, pm, ctx + '+pattern', depth + 1)
        if t == 'image':
            hits.append((e, m, ctx)); return
        if t == 'text':
            fs = num(style_prop(e, 'font-size'))
            texts.append({'fs_root': (fs or 0) * sy(m), 'fs_attr': fs, 'family': style_prop(e, 'font-family'), 'ctx': ctx})
        if t == 'use':
            href = (e.get(XL) or e.get('href') or '').lstrip('#')
            if href in ids:
                um = mul(m, (1, 0, 0, 1, num(e.get('x'), 0), num(e.get('y'), 0)))
                walk_any(ids[href], um, ctx, depth + 1)
            return
        for ch in e: walk(ch, m, ctx, depth + 1)
    def walk_any(e, ctm, ctx, depth):
        # like walk, but allowed to render a defs-resident element reached by reference
        t = tag(e)
        if t in ('symbol',):
            for ch in e: walk(ch, ctm, ctx, depth + 1)
            return
        if t in NONRENDER and t != 'symbol': return
        walk(e, ctm, ctx, depth)
    for ch in root: walk(ch, I, 'body')
    imgs = []
    for e, m, ctx in hits:
        info = decode(e)
        w_attr, h_attr = num(e.get('width')), num(e.get('height'))
        placed_w = (w_attr or 0) * sx(m); placed_h = (h_attr or 0) * sy(m)
        px = info.get('px')
        dens = (px[0] / placed_w) if px and placed_w else None
        imgs.append({'id': e.get('id'), 'ctx': ctx, 'placed_w': round(placed_w, 2), 'placed_h': round(placed_h, 2),
                     'px_per_unit': round(dens, 3) if dens else None, **{k: v for k, v in info.items() if k != 'qtables'},
                     'qtables': info.get('qtables'),
                     'area_frac': round(placed_w * placed_h / (vb[2] * vb[3]), 3) if vb else None})
    counts = {}
    for e in root.iter():
        counts[tag(e)] = counts.get(tag(e), 0) + 1
    return {'width': root.get('width'), 'height': root.get('height'), 'viewBox': vb, 'images': imgs, 'texts': texts,
            'counts': {k: counts.get(k, 0) for k in ('path', 'image', 'use', 'mask', 'linearGradient', 'radialGradient', 'pattern', 'text', 'tspan', 'filter', 'clipPath')}}

if __name__ == '__main__':
    for p in sys.argv[1:]:
        d = analyse(p)
        print('==', p.split('/')[-1][:100], d['width'], d['height'], d['viewBox'], d['counts'])
        for im in d['images'][:12]:
            print('   ', im['ctx'], im.get('fmt'), im.get('mode'), im.get('px'), 'placed', im['placed_w'], 'x', im['placed_h'], 'px/unit', im['px_per_unit'], 'area', im['area_frac'], 'distinct', im.get('distinct'), 'alpha', im.get('alpha'), 'luma', im.get('luma'), 'pal', im.get('palette'))
        if len(d['images']) > 12: print('    ...', len(d['images']), 'image uses in all')
        fs = sorted(t['fs_root'] for t in d['texts'] if t['fs_root'])
        if fs: print('    text sizes (root units): min', round(fs[0], 2), 'median', round(fs[len(fs)//2], 2), 'max', round(fs[-1], 2), 'n', len(fs), 'families', sorted(set(str(t['family']) for t in d['texts']))[:4])
