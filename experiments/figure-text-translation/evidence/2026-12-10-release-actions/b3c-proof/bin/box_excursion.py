"""box_excursion.py <before artwork.svg> <out.json> <k>=<after artwork.svg> ...
For every image whose tag changed, the placed box (use transform x image width/height) before and after:
the widest OUTWARD excursion of any edge, the widest INWARD move, and how many images move inward more
than 1/k (what a per-edge reading of 'within +-1/k' would refuse)."""
import json, re, sys
TAG = lambda n: re.compile(rb'<' + n + rb'(?=[\s/>])(?:[^>"\']|"[^"]*"|\'[^\']*\')*>')  # noqa: E731
def attr(t, n):
    m = re.search(rb'\s' + re.escape(n) + rb'="([^"]*)"', t)
    return None if m is None else m.group(1)
def tf(s):
    if s is None:
        return (1, 0, 0, 1, 0, 0)
    return tuple(float(v) for v in re.split(rb'[\s,]+', re.fullmatch(rb'matrix\(([^()]*)\)', s).group(1).strip()))
def boxes(path):
    d = open(path, 'rb').read()
    imgs = {attr(m.group(0), b'id'): m.group(0) for m in TAG(rb'image').finditer(d)}
    uses = {attr(m.group(0), b'xlink:href')[1:]: m.group(0) for m in TAG(rb'use').finditer(d) if attr(m.group(0), b'xlink:href')}
    out = {}
    for i, it in imgs.items():
        t = tf(attr(uses[i], b'transform'))
        w, h = float(attr(it, b'width')), float(attr(it, b'height'))
        xs, ys = (t[4], t[0] * w + t[4]), (t[5], t[3] * h + t[5])
        out[i] = (min(xs), min(ys), max(xs), max(ys), it)
    return out
b = boxes(sys.argv[1])
res = {'before': sys.argv[1]}
for arg in sys.argv[3:]:
    k, path = arg.split('=', 1)
    k = int(k)
    a = boxes(path)
    g = [i for i in a if a[i][4] != b[i][4]]
    out = [max(b[i][0] - a[i][0], b[i][1] - a[i][1], a[i][2] - b[i][2], a[i][3] - b[i][3]) for i in g]
    inn = [max(a[i][0] - b[i][0], a[i][1] - b[i][1], b[i][2] - a[i][2], b[i][3] - a[i][3]) for i in g]
    res[f'k{k}'] = {'after': path, 'grown': len(g), 'maxOutwardPt': round(max(out), 6),
                    'imagesWithOutward': sum(v > 1e-9 for v in out), 'maxInwardPt': round(max(inn), 6),
                    'imagesInwardOver1/k': sum(v > 1 / k + 1e-6 for v in inn),
                    'imagesInwardOver1-1/k': sum(v > 1 - 1 / k + 1e-6 for v in inn)}
    print(json.dumps(res[f'k{k}']))
json.dump(res, open(sys.argv[2], 'w'), indent=1)
