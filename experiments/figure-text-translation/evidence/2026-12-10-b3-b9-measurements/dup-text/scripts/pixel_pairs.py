"""Pixel difference between each figure's render and its dedup render (pair.mjs output).

usage: FIGTEXT_PYLIBS=<pylibs> python3 -I pixel_pairs.py <png-dir> <basename>...
For each <b>_IS.png / <b>_IS.dedup.png pair, two metrics: `luma` compares PIL's 8-bit grayscale ('L')
of each render, `maxchannel` takes the largest per-channel RGB difference (stricter: it counts
coloured edge pixels a grayscale difference averages away). Each reports the pixels over 40 and over
20 levels, and the largest difference. Both renders must be the same size."""
import json, os, sys
sys.path.insert(0, os.environ['FIGTEXT_PYLIBS'])
import numpy as np
from PIL import Image

png_dir, names = sys.argv[1], sys.argv[2:]
rows = []
for b in names:
    ia = Image.open(os.path.join(png_dir, b + '_IS.png'))
    idd = Image.open(os.path.join(png_dir, b + '_IS.dedup.png'))
    if ia.size != idd.size:
        raise SystemExit(f'{b}: sizes differ {ia.size} vs {idd.size}')
    row = {'figure': b, 'size': list(ia.size)}
    for name, mode in (('luma', 'L'), ('maxchannel', 'RGB')):
        a = np.asarray(ia.convert(mode), dtype=np.int16)
        d = np.asarray(idd.convert(mode), dtype=np.int16)
        diff = np.abs(a - d) if mode == 'L' else np.abs(a - d).max(axis=2)
        row[name] = {'px_gt40': int((diff > 40).sum()), 'px_gt20': int((diff > 20).sum()), 'max': int(diff.max())}
    rows.append(row)
print(json.dumps({'pairs': rows, 'done': len(rows)}, indent=1))
