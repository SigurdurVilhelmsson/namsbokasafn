"""Per text run: is it visible in the SOURCE figure?

For every figure in the cached prepare corpus (source PDF + the text-stripped artwork.pdf +
runs.json), render both at 3 px/pt and count, inside each run's glyph box, the pixels the
text removal changed. A run the source draws changes its box; a run the source clips away
(or covers) changes nothing. The composer redraws every run, so a run invisible in the source
is a candidate for text ours draws and the source does not.

Read-only on the cache; writes only to OUT. Terminal marker: the last line of OUT/visibility.jsonl
is {"done": true, ...}.
"""
import json, os, subprocess, sys, tempfile
sys.path.insert(0, '/home/siggi/dev/repos/namsbokasafn-efni/experiments/figure-text-translation/pylibs')
import numpy as np
from PIL import Image

SPREP, OUT = sys.argv[1], sys.argv[2]
SCALE = 3.0                      # px per pt
DIFF = 40                        # max-channel difference that counts as "changed"
os.makedirs(OUT, exist_ok=True)

def cropbox(pdf):
    out = subprocess.run(['pdfinfo', '-box', pdf], capture_output=True, text=True, check=True).stdout
    for line in out.splitlines():
        if line.startswith('CropBox:'):
            return [float(v) for v in line.split()[1:5]]
    raise RuntimeError('no CropBox')

def render(pdf, tmp, stem):
    base = os.path.join(tmp, stem)
    subprocess.run(['pdftocairo', '-png', '-singlefile', '-r', str(72 * SCALE), pdf, base], check=True,
                   capture_output=True)
    return np.asarray(Image.open(base + '.png').convert('RGB'), dtype=np.int16)

def run_box(r, cb):
    """The run's glyph box from its page-space origin (x, y), direction (rot, degrees), advance (adv)
    and effective size - NOT from tm, whose scale is the font size in some figures and 1 in others."""
    import math
    th = math.radians(r.get('rot') or 0.0); size = r['size'] or 1.0
    ux, uy = math.cos(th), math.sin(th); vx, vy = -uy, ux
    llx, lly, urx, ury = cb
    xs, ys = [], []
    for u in (0.0, r['adv']):
        for v in (-0.22 * size, 0.78 * size):
            px, py = r['x'] + u * ux + v * vx, r['y'] + u * uy + v * vy
            xs.append((px - llx) * SCALE); ys.append((ury - py) * SCALE)
    return min(xs), min(ys), max(xs), max(ys)

out = open(os.path.join(OUT, 'visibility.jsonl'), 'w')
names = sorted(os.listdir(SPREP)); nfig = nrun = 0
if len(sys.argv) > 3 and sys.argv[3]:
    names = [n for n in names if n in set(sys.argv[3].split(','))]
for b in names:
    d = os.path.join(SPREP, b)
    src, art = os.path.join(d, b + '.pdf'), os.path.join(d, 'artwork.pdf')
    runs = json.load(open(os.path.join(d, 'runs.json')))
    try:
        cb = cropbox(src)
        with tempfile.TemporaryDirectory(dir=os.path.expanduser('~/.cache/pw-tmp')) as tmp:
            S, A = render(src, tmp, 'src'), render(art, tmp, 'art')
    except Exception as ex:
        out.write(json.dumps({'figure': b, 'error': str(ex)[:300]}) + '\n'); out.flush(); continue
    if S.shape != A.shape:
        out.write(json.dumps({'figure': b, 'error': f'shape {S.shape} vs {A.shape}'}) + '\n'); out.flush(); continue
    ch = np.abs(S - A).max(axis=2) > DIFF
    H, W = ch.shape; recs = []
    for i, r in enumerate(runs):
        if not r.get('text', '').strip():
            continue
        x0, y0, x1, y1 = run_box(r, cb)
        X0, Y0, X1, Y1 = max(0, int(x0)), max(0, int(y0)), min(W, int(np.ceil(x1))), min(H, int(np.ceil(y1)))
        if X1 <= X0 or Y1 <= Y0:
            recs.append({'i': i, 'text': r['text'], 'offpage': True, 'box': [round(x0), round(y0), round(x1), round(y1)]})
            continue
        sub = ch[Y0:Y1, X0:X1]; area = sub.size; n = int(sub.sum())
        cols = sub.any(axis=0); cover = float(cols.mean()) if cols.size else 0.0
        recs.append({'i': i, 'text': r['text'], 'n': n, 'area': area, 'vis': round(n / area, 4),
                     'cover': round(cover, 3), 'box': [X0, Y0, X1, Y1], 'size': r['size'], 'rot': r.get('rot', 0)})
    out.write(json.dumps({'figure': b, 'W': W, 'H': H, 'runs': recs}) + '\n'); out.flush()
    nfig += 1; nrun += len(recs)
out.write(json.dumps({'done': True, 'figures': nfig, 'runs': nrun}) + '\n'); out.close()
print('done', nfig, nrun)
