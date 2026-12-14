"""Pixel difference between each census.mjs pair: <base>.asis.png (as committed) and <base>.fixed.png
(every <mask> given maskUnits="userSpaceOnUse" over a large region, nothing else changed).

usage: FIGTEXT_PYLIBS=<pylibs> python3 -I mask_diff.py <png-dir>   (prints a JSON list, kevpoly first)
Per pair: size, pixels whose largest per-channel difference exceeds 40 (and their share) and 10, the
largest difference, and the bounding box of the pixels over 40 (null when there are none)."""
import json, os, sys
sys.path.insert(0, os.environ['FIGTEXT_PYLIBS'])
import numpy as np
from PIL import Image

d = sys.argv[1]
rows = []
for f in sorted(os.listdir(d)):
    if not f.endswith('.asis.png'):
        continue
    base = f[:-len('.asis.png')]
    a = np.asarray(Image.open(os.path.join(d, f)).convert('RGB'), dtype=np.int16)
    b = np.asarray(Image.open(os.path.join(d, base + '.fixed.png')).convert('RGB'), dtype=np.int16)
    if a.shape != b.shape:
        raise SystemExit(f'{base}: sizes differ')
    x = np.abs(a - b).max(axis=2)
    ys, xs = np.nonzero(x > 40)
    rows.append({'base': base, 'size': [int(a.shape[1]), int(a.shape[0])], 'px>40': int((x > 40).sum()),
                 'frac>40': round(float((x > 40).mean()), 4), 'px>10': int((x > 10).sum()), 'max': int(x.max()),
                 'bbox': [int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1] if len(xs) else None})
rows.sort(key=lambda r: -r['px>40'])
print(json.dumps(rows))
